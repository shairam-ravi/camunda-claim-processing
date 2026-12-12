package com.claimprocessing;

import io.camunda.client.annotation.Deployment;
import java.util.TimeZone;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
@Deployment(resources = {"classpath*:/camunda/*.bpmn", "classpath*:/camunda/*.dmn"})
public class ClaimsApplication {

  public static void main(String[] args) {
    // All timestamps are UTC; also avoids legacy JVM zone ids that Postgres rejects.
    TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
    SpringApplication.run(ClaimsApplication.class, args);
  }
}
