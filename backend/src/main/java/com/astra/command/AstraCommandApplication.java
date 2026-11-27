package com.astra.command;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class AstraCommandApplication {

	public static void main(String[] args) {
		SpringApplication.run(AstraCommandApplication.class, args);
	}

}
