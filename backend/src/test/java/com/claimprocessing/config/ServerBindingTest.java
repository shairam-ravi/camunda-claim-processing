package com.claimprocessing.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

/** DEC-5: act-as trusts X-User, so the demo backend must not be reachable from the network. */
class ServerBindingTest {

  @Test
  @DisplayName("DEC-5: the backend listens on 127.0.0.1 by default, not on every interface")
  void bindsToLoopbackByDefault() throws Exception {
    var env = new StandardEnvironment();
    new YamlPropertySourceLoader().load("app", new ClassPathResource("application.yaml"))
        .forEach(env.getPropertySources()::addLast);

    assertThat(env.getProperty("server.address")).isEqualTo("127.0.0.1");
  }
}
