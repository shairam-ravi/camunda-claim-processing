package com.claimprocessing.intake;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** R-1 upload endpoint: CSV only, size limit, error mapping (R-1.4). */
@WebMvcTest(controllers = IntakeController.class)
class IntakeControllerTest {

  @Autowired MockMvc mvc;
  @MockitoBean RequestIntakeService intake;

  private static IntakeResult ok() {
    return new IntakeResult("REQ-20261212-ABC123", false, 3, false, 0, List.of());
  }

  @Test
  @DisplayName("R-1: CSV upload -> 201 with the request reference")
  void uploadCsv() throws Exception {
    when(intake.ingest(any())).thenReturn(ok());

    mvc.perform(multipart("/api/requests")
            .file(new MockMultipartFile("file", "claims.csv", "text/csv", "a,b\n".getBytes()))
            .header("X-User", "admin1"))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.referenceNo").value("REQ-20261212-ABC123"))
        .andExpect(jsonPath("$.claimCount").value(3));

    ArgumentCaptor<IncomingRequest> captor = ArgumentCaptor.forClass(IncomingRequest.class);
    verify(intake).ingest(captor.capture());
    org.assertj.core.api.Assertions.assertThat(captor.getValue().sender()).isEqualTo("admin1");
  }

  @Test
  @DisplayName("R-1: a non-CSV upload is rejected with 400")
  void rejectsNonCsv() throws Exception {
    mvc.perform(multipart("/api/requests")
            .file(new MockMultipartFile("file", "claims.xlsx", "application/vnd.ms-excel", new byte[] {1})))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.detail").exists());
    verify(intake, never()).ingest(any());
  }

  @Test
  @DisplayName("R-1: an empty upload is rejected with 400")
  void rejectsEmpty() throws Exception {
    mvc.perform(multipart("/api/requests")
            .file(new MockMultipartFile("file", "claims.csv", "text/csv", new byte[0])))
        .andExpect(status().isBadRequest());
  }

  @Test
  @DisplayName("R-1: an oversized upload is rejected with 400")
  void rejectsOversized() throws Exception {
    byte[] big = new byte[IntakeController.MAX_UPLOAD_BYTES + 1];
    mvc.perform(multipart("/api/requests")
            .file(new MockMultipartFile("file", "claims.csv", "text/csv", big)))
        .andExpect(status().isBadRequest());
    verify(intake, never()).ingest(any());
  }

  @Test
  @DisplayName("R-1.4: Camunda unavailable -> 503, caller retries")
  void processStartFailureIs503() throws Exception {
    when(intake.ingest(any())).thenThrow(new ProcessStartException("Camunda unavailable", new RuntimeException()));

    mvc.perform(multipart("/api/requests")
            .file(new MockMultipartFile("file", "claims.csv", "text/csv", "a,b\n".getBytes())))
        .andExpect(status().isServiceUnavailable());
  }
}
