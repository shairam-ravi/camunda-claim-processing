package com.claimprocessing.intake;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.claimprocessing.claims.Channel;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** DEC-9: in the demo profile the simulated email feeds the same intake path as upload. */
@WebMvcTest(controllers = SimulatedEmailController.class)
@ActiveProfiles("demo")
class SimulatedEmailControllerTest {

  static final String PATH = "/api/dev/simulated-email";

  @Autowired MockMvc mvc;
  @MockitoBean RequestIntakeService intake;

  @Test
  @DisplayName("DEC-9: builds an EMAIL request with Message-ID, body and attachments")
  void simulatesEmail() throws Exception {
    when(intake.ingest(any())).thenReturn(new IntakeResult("REQ-20261212-ABC123", false, 3, false, 0, List.of()));

    mvc.perform(multipart(PATH)
            .file(new MockMultipartFile("attachments", "batch.csv", "text/csv", "a,b\n".getBytes()))
            .param("from", "sender@example.com")
            .param("subject", "Claims")
            .param("messageId", "<m1@example.com>")
            .param("body", "Please process"))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.referenceNo").value("REQ-20261212-ABC123"));

    ArgumentCaptor<IncomingRequest> captor = ArgumentCaptor.forClass(IncomingRequest.class);
    verify(intake).ingest(captor.capture());
    var req = captor.getValue();
    assertThat(req.channel()).isEqualTo(Channel.EMAIL);
    assertThat(req.sourceMessageId()).isEqualTo("<m1@example.com>");
    assertThat(req.sender()).isEqualTo("sender@example.com");
    assertThat(req.documents()).extracting(IncomingDocument::filename).containsExactly("email-body.txt", "batch.csv");
  }

  @Test
  @DisplayName("R-1.3: a duplicate Message-ID answers 200 with duplicate=true")
  void duplicateIs200() throws Exception {
    when(intake.ingest(any())).thenReturn(new IntakeResult("REQ-20261212-ABC123", true, 3, false, 0, List.of()));

    mvc.perform(multipart(PATH).param("from", "s@example.com").param("messageId", "<m1@example.com>"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.duplicate").value(true));
  }

  @Test
  @DisplayName("from and messageId are required")
  void requiresFromAndMessageId() throws Exception {
    mvc.perform(multipart(PATH).param("from", "s@example.com")).andExpect(status().isBadRequest());
  }
}
