package com.claimprocessing.intake;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** DEC-9: without the demo profile the simulated-email endpoint does not exist. */
@WebMvcTest(controllers = SimulatedEmailController.class)
class SimulatedEmailDisabledTest {

  @Autowired MockMvc mvc;
  @MockitoBean RequestIntakeService intake;

  @Test
  @DisplayName("DEC-9: no demo profile -> 404")
  void notMapped() throws Exception {
    mvc.perform(multipart(SimulatedEmailControllerTest.PATH)
            .param("from", "s@example.com")
            .param("messageId", "<m@example.com>"))
        .andExpect(status().isNotFound());
  }
}
