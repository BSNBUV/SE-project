FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY . .
RUN chmod +x mvnw && ./mvnw -q -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
RUN useradd --system --uid 10001 astra
COPY --from=build /app/target/*.jar app.jar
USER astra
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
