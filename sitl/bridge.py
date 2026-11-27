"""Loopback-only MAVLink bridge for project-managed ArduPilot SITL children."""
import collections
import hmac
import json
import math
import os
from pathlib import Path
import signal
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ["MAVLINK20"] = "1"
from pymavlink import mavutil

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".runtime"
ARDUPILOT = RUNTIME / "ardupilot"
BINARY = ARDUPILOT / "build/sitl/bin/arducopter"
KEY = os.environ.get("ASTRA_SITL_BRIDGE_TOKEN", "")
M = mavutil.mavlink


class Vehicle:
    def __init__(self, slot, name, lat, lon):
        self.id = f"ArduPilot-{slot + 1:02d}"
        self.name, self.latitude, self.longitude = name, lat, lon
        self.home_lat, self.home_lon = lat, lon
        self.system_id, self.port = slot + 1, 5760 + slot * 10
        self.altitude, self.battery, self.gps_fix = 0.0, -1.0, 0
        self.armed, self.mode, self.phase = False, "BOOTING", "STARTING"
        self.mission_id, self.mission_status = None, None
        self.waypoint_count, self.reached, self.progress = 0, 0, 0.0
        self.last_heartbeat, self.last_position, self.started_at = 0.0, 0.0, time.time()
        self.messages = collections.deque(maxlen=1000)
        self.events = collections.deque(maxlen=100)
        self.condition, self.command_lock, self.tx_lock = threading.Condition(), threading.Lock(), threading.Lock()
        self.closed, self.conn = False, None
        folder = RUNTIME / "sitl-vehicles" / self.id
        folder.mkdir(parents=True, exist_ok=True)
        with socket.socket() as check:
            check.bind(("127.0.0.1", self.port))
        self.log = (folder / "autopilot.log").open("ab")
        self.process = subprocess.Popen([
            str(BINARY), "-I", str(slot), "--model", "+", "--speedup", "4",
            "--home", f"{lat},{lon},584,0", "--sysid", str(self.system_id),
            "--defaults", str(ARDUPILOT / "Tools/autotest/default_params/copter.parm"),
        ], cwd=folder, stdout=self.log, stderr=subprocess.STDOUT, start_new_session=True)
        threading.Thread(target=self.read, daemon=True, name=self.id).start()

    def read(self):
        try:
            deadline = time.monotonic() + 25
            while time.monotonic() < deadline and not self.closed:
                if self.process.poll() is not None:
                    raise RuntimeError("ArduPilot exited; inspect autopilot.log")
                try:
                    self.conn = mavutil.mavlink_connection(f"tcp:127.0.0.1:{self.port}", source_system=250, source_component=190, dialect="ardupilotmega")
                    break
                except OSError:
                    time.sleep(0.2)
            if self.conn is None:
                raise RuntimeError("Timed out connecting to managed SITL process")
            heartbeat_at = 0
            while not self.closed and self.process.poll() is None:
                if time.monotonic() - heartbeat_at > 1:
                    with self.tx_lock:
                        self.conn.mav.heartbeat_send(M.MAV_TYPE_GCS, M.MAV_AUTOPILOT_INVALID, 0, 0, 0)
                    heartbeat_at = time.monotonic()
                msg = self.conn.recv_match(blocking=True, timeout=0.2)
                if msg is None or msg.get_srcSystem() != self.system_id:
                    continue
                now, kind = time.time(), msg.get_type()
                with self.condition:
                    if kind == "HEARTBEAT" and msg.autopilot == M.MAV_AUTOPILOT_ARDUPILOTMEGA:
                        self.last_heartbeat = now
                        was_armed = self.armed
                        self.armed = bool(msg.base_mode & M.MAV_MODE_FLAG_SAFETY_ARMED)
                        self.mode = mavutil.mode_string_v10(msg)
                        if self.phase == "STARTING":
                            self.phase = "READY"
                            self.conn.mav.request_data_stream_send(self.system_id, 1, M.MAV_DATA_STREAM_ALL, 4, 1)
                        if was_armed and not self.armed and self.mission_id is not None:
                            self.mission_status = "STOPPED" if self.phase == "LANDING" else "COMPLETED" if self.reached >= self.waypoint_count and self.waypoint_count else "FAILURE"
                            if self.mission_status == "COMPLETED":
                                self.progress = 100.0
                            self.phase = "READY"
                    elif kind == "GLOBAL_POSITION_INT":
                        self.latitude, self.longitude = msg.lat / 1e7, msg.lon / 1e7
                        self.altitude = max(0.0, msg.relative_alt / 1000)
                        self.last_position = now
                    elif kind in ("SYS_STATUS", "BATTERY_STATUS") and msg.battery_remaining >= 0:
                        self.battery = float(msg.battery_remaining)
                    elif kind == "GPS_RAW_INT":
                        self.gps_fix = msg.fix_type
                    elif kind == "MISSION_ITEM_REACHED":
                        if 2 <= msg.seq <= self.waypoint_count + 1:
                            self.reached = max(self.reached, msg.seq - 1)
                            self.progress = min(95.0, self.reached / max(1, self.waypoint_count) * 95.0)
                        self.events.append({"timestamp": now, "type": "WAYPOINT_REACHED", "message": f"Autopilot reached mission item {msg.seq}"})
                    elif kind == "STATUSTEXT":
                        text = msg.text.decode(errors="replace") if isinstance(msg.text, bytes) else msg.text
                        self.events.append({"timestamp": now, "type": "AUTOPILOT_STATUS", "message": text})
                    self.messages.append((now, msg))
                    self.condition.notify_all()
        except Exception as error:
            self.phase = "ERROR"
            self.events.append({"timestamp": time.time(), "type": "ADAPTER_ERROR", "message": str(error)})
        finally:
            if not self.closed and self.phase != "ERROR":
                self.phase = "LOST"

    def snapshot(self):
        with self.condition:
            connected = self.process.poll() is None and time.time() - self.last_heartbeat < 5
            status = self.phase if connected or self.phase in ("STARTING", "ERROR") else "LOST"
            return {"id": self.id, "name": self.name, "adapter": "ArduPilotSITL", "status": status,
                "systemId": self.system_id, "port": self.port, "mode": self.mode, "armed": self.armed,
                "gpsFix": self.gps_fix, "latitude": self.latitude, "longitude": self.longitude,
                "homeLatitude": self.home_lat, "homeLongitude": self.home_lon, "altitude": self.altitude,
                "battery": self.battery, "missionId": self.mission_id, "missionStatus": self.mission_status,
                "progress": self.progress, "lastPositionAt": self.last_position,
                "lastHeartbeatAt": self.last_heartbeat, "events": list(self.events), "simulationOnly": True}

    def wait(self, kinds, since, timeout=10, predicate=lambda msg: True):
        deadline = time.monotonic() + timeout
        with self.condition:
            while True:
                for timestamp, msg in self.messages:
                    if timestamp >= since and msg.get_type() in kinds and predicate(msg):
                        return timestamp, msg
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise RuntimeError("Autopilot response timed out: " + "/".join(kinds))
                self.condition.wait(min(0.2, remaining))

    def command(self, command, *parameters):
        sent = time.time()
        params = list(parameters) + [0] * (7 - len(parameters))
        with self.tx_lock:
            self.conn.mav.command_long_send(self.system_id, 1, command, 0, *params)
        _, ack = self.wait(["COMMAND_ACK"], sent, predicate=lambda msg: msg.command == command)
        if ack.result not in (M.MAV_RESULT_ACCEPTED, M.MAV_RESULT_IN_PROGRESS):
            detail = self.events[-1]["message"] if self.events else "Command rejected"
            raise RuntimeError(f"ArduPilot rejected command {command} (result {ack.result}): {detail}")

    def execute(self, payload):
        with self.command_lock:
            if self.phase != "READY" or self.armed:
                raise RuntimeError("Vehicle must be ready and disarmed before mission upload")
            if self.gps_fix < 3 or not self.last_position:
                raise RuntimeError("Simulator GPS is initializing; retry when GPS fix is ready")
            if self.mission_id is not None and self.mission_status not in ("COMPLETED", "STOPPED", "FAILURE"):
                raise RuntimeError("Vehicle already has an active mission")
            points = payload["waypoints"]
            if len(points) < 2 or len(points) > 500:
                raise ValueError("Mission requires 2 to 500 waypoints")
            items = [(M.MAV_CMD_NAV_WAYPOINT, self.home_lat, self.home_lon, 0),
                (M.MAV_CMD_NAV_TAKEOFF, points[0]["latitude"], points[0]["longitude"], points[0]["altitude"])]
            for point in points:
                lat, lon, alt = (float(point[k]) for k in ("latitude", "longitude", "altitude"))
                if not all(math.isfinite(v) for v in (lat, lon, alt)) or not (-90 <= lat <= 90 and -180 <= lon <= 180 and 5 <= alt <= 120):
                    raise ValueError("Waypoint coordinates or altitude out of bounds")
                if math.hypot(lat - self.home_lat, (lon - self.home_lon) * math.cos(math.radians(lat))) > 0.05:
                    raise ValueError("SITL mission must remain within approximately 5 km of its launch point")
                items.append((M.MAV_CMD_NAV_WAYPOINT, lat, lon, alt))
            items.append((M.MAV_CMD_NAV_LAND, points[-1]["latitude"], points[-1]["longitude"], 0))
            sent = time.time()
            with self.tx_lock:
                self.conn.mav.mission_count_send(self.system_id, 1, len(items))
            upload_deadline, count = time.monotonic() + 30, 0
            while time.monotonic() < upload_deadline:
                timestamp, msg = self.wait(["MISSION_REQUEST_INT", "MISSION_REQUEST", "MISSION_ACK"], sent)
                sent = timestamp + 0.000001
                if msg.get_type() == "MISSION_ACK":
                    if msg.type != M.MAV_MISSION_ACCEPTED:
                        raise RuntimeError(f"Mission upload rejected: {msg.type}")
                    break
                if msg.seq >= len(items):
                    raise RuntimeError("Autopilot requested an invalid mission sequence")
                command, lat, lon, alt = items[msg.seq]
                with self.tx_lock:
                    self.conn.mav.mission_item_int_send(self.system_id, 1, msg.seq,
                        M.MAV_FRAME_GLOBAL_RELATIVE_ALT_INT, command, 0, 1, 0, 2, 0, 0,
                        int(round(lat * 1e7)), int(round(lon * 1e7)), alt)
                count += 1
            else:
                raise RuntimeError("Mission upload timed out")
            self.events.append({"timestamp": time.time(), "type": "MISSION_UPLOAD_ACK", "message": f"ArduPilot accepted {len(items)} items ({len(points)} route waypoints plus home/takeoff/land)"})
            self.command(M.MAV_CMD_DO_SET_MODE, M.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, 4)
            self.command(M.MAV_CMD_COMPONENT_ARM_DISARM, 1)
            try:
                self.command(M.MAV_CMD_MISSION_START, 1, len(items) - 1)
            except Exception:
                self.command(M.MAV_CMD_NAV_LAND)
                raise
            self.mission_id, self.mission_status = int(payload["id"]), "EXECUTING"
            self.waypoint_count, self.reached, self.progress = len(points), 0, 0.0
            self.phase = "FLYING"
            return self.snapshot()

    def action(self, action):
        with self.command_lock:
            if action == "reset":
                if self.armed:
                    raise RuntimeError("Wait until the autopilot lands and disarms before reset")
                self.mission_id, self.mission_status, self.progress = None, None, 0.0
                return self.snapshot()
            if action == "close":
                if self.armed:
                    raise RuntimeError("Land the virtual vehicle before removing it")
                self.close()
                return {"closed": True}
            if not self.armed:
                raise RuntimeError("Vehicle is not executing an armed mission")
            if action == "pause":
                self.command(M.MAV_CMD_DO_PAUSE_CONTINUE, 0)
                self.mission_status, self.phase = "PAUSED", "PAUSED"
            elif action == "resume":
                self.command(M.MAV_CMD_DO_PAUSE_CONTINUE, 1)
                self.mission_status, self.phase = "EXECUTING", "FLYING"
            elif action == "emergency-stop":
                self.command(M.MAV_CMD_NAV_LAND)
                self.phase, self.mission_status = "LANDING", "STOPPED"
            else:
                raise ValueError("Unknown simulator action")
            return self.snapshot()

    def close(self):
        self.closed = True
        if self.conn is not None:
            self.conn.close()
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.log.close()


vehicles = {}
fleet_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, body):
        data = json.dumps(body, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def dispatch(self):
        if not KEY or not hmac.compare_digest(self.headers.get("X-Astra-Bridge-Key", ""), KEY):
            return self.respond(401, {"message": "Bridge authentication required"})
        try:
            route = self.path.strip("/").split("/")
            payload = {}
            if self.command == "POST":
                if self.headers.get("Transfer-Encoding"):
                    raise ValueError("Bridge requests must use a bounded Content-Length body")
                length = int(self.headers.get("Content-Length", 0))
                if length < 0 or length > 200000:
                    raise ValueError("Request body too large")
                payload = json.loads(self.rfile.read(length)) if length else {}
                if not isinstance(payload, dict):
                    raise ValueError("Expected a JSON object")
            if route == ["health"] and self.command == "GET":
                return self.respond(200, {"status": "UP", "simulator": "ArduPilot SITL", "binaryReady": BINARY.is_file(), "simulationOnly": True})
            if route == ["vehicles"] and self.command == "GET":
                with fleet_lock:
                    rows = [vehicle.snapshot() for vehicle in vehicles.values()]
                return self.respond(200, {"vehicles": rows, "simulationOnly": True})
            if route == ["vehicles"] and self.command == "POST":
                if not BINARY.is_file():
                    raise RuntimeError("ArduPilot executable is not installed; run scripts/setup-sitl.sh")
                lat, lon = float(payload.get("latitude", 12.9716)), float(payload.get("longitude", 77.5946))
                if not math.isfinite(lat) or not math.isfinite(lon) or abs(lat) > 85 or abs(lon) > 180:
                    raise ValueError("Invalid simulated launch location")
                name = str(payload.get("name", "Virtual Copter")).strip()[:100]
                with fleet_lock:
                    slots = [i for i in range(5) if f"ArduPilot-{i+1:02d}" not in vehicles]
                    if not slots:
                        raise RuntimeError("Maximum five virtual vehicles")
                    vehicle = Vehicle(slots[0], name, lat, lon)
                    vehicles[vehicle.id] = vehicle
                return self.respond(201, vehicle.snapshot())
            if len(route) >= 2 and route[0] == "vehicles":
                vehicle = vehicles.get(route[1])
                if vehicle is None:
                    return self.respond(404, {"message": "Virtual vehicle not found"})
                if len(route) == 2 and self.command == "GET":
                    return self.respond(200, vehicle.snapshot())
                if len(route) == 3 and self.command == "POST":
                    if route[2] == "execute":
                        return self.respond(200, vehicle.execute(payload))
                    result = vehicle.action(route[2])
                    if route[2] == "close":
                        with fleet_lock:
                            vehicles.pop(vehicle.id, None)
                    return self.respond(200, result)
            self.respond(404, {"message": "Unknown bridge endpoint"})
        except (ValueError, TypeError, KeyError) as error:
            self.respond(400, {"message": str(error)})
        except Exception as error:
            self.respond(409, {"message": str(error)})

    do_GET = dispatch
    do_POST = dispatch


def shutdown(*_):
    for vehicle in list(vehicles.values()):
        vehicle.close()
    os._exit(0)


if __name__ == "__main__":
    if not KEY:
        raise SystemExit("ASTRA_SITL_BRIDGE_TOKEN is required")
    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    ThreadingHTTPServer(("127.0.0.1", 8091), Handler).serve_forever()
