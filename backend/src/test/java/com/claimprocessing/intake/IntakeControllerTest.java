package com.claimprocessing.intake;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.claimprocessing.actas.ActAsConfig;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

/** R-1 upload endpoint: CSV only, size limit, error mapping (R-1.4), acting user as sender (U-1). */
@WebMvcTest(controllers = IntakeController.class)
@Import(ActAsConfig.class)
class IntakeControllerTest {

  @Autowired MockMvc mvc;
  @MockitoBean RequestIntakeService intake;
  @MockitoBean AppUsers users;

  @BeforeEach
  void knownUsers() {
    when(users.find("admin1")).thenReturn(Optional.of(new CurrentUser("admin1", "Avery Admin", Role.ADMIN)));
    when(users.find("handler1"))
        .thenReturn(Optional.of(new CurrentUser("handler1", "Casey Handler", Role.HANDLER)));
  }

  private static IntakeResult ok() {
    return new IntakeResult("REQ-20261212-ABC123", false, 3, false, 0, List.of());
  }

  private static MockMultipartFile csv(byte[] content) {
    return new MockMultipartFile("file", "claims.csv", "text/csv", content);
  }

  private static MockMultipartHttpServletRequestBuilder uploadAs(String user, MockMultipartFile file) {
    var request = multipart("/api/requests").file(file);
    return user == null ? request : (MockMultipartHttpServletRequestBuilder) request.header("X-User", user);
  }

  private String sentSender() {
    ArgumentCaptor<IncomingRequest> captor = ArgumentCaptor.forClass(IncomingRequest.class);
    verify(intake).ingest(captor.capture());
    return captor.getValue().sender();
  }

  @Test
  @DisplayName("R-1: CSV upload -> 201 with the request reference")
  void uploadCsv() throws Exception {
    when(intake.ingest(any())).thenReturn(ok());

    mvc.perform(uploadAs("admin1", csv("a,b\n".getBytes())))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.referenceNo").value("REQ-20261212-ABC123"))
        .andExpect(jsonPath("$.claimCount").value(3));

    assertThat(sentSender()).isEqualTo("admin1");
  }

  @Test
  @DisplayName("R-1, U-1: any active user may upload; the sender is the acting user")
  void handlerMayUpload() throws Exception {
    when(intake.ingest(any())).thenReturn(ok());

    mvc.perform(uploadAs("handler1", csv("a,b\n".getBytes()))).andExpect(status().isCreated());

    assertThat(sentSender()).isEqualTo("handler1");
  }

  @Test
  @DisplayName("U-1, O-1: an upload without X-User is a 401 and stores nothing")
  void uploadNeedsActingUser() throws Exception {
    mvc.perform(uploadAs(null, csv("a,b\n".getBytes()))).andExpect(status().isUnauthorized());
    verify(intake, never()).ingest(any());
  }

  @Test
  @DisplayName("U-1, O-1: an upload by an unknown or inactive user is a 401 and stores nothing")
  void uploadByUnknownUserRejected() throws Exception {
    when(users.find("ghost")).thenReturn(Optional.empty());

    mvc.perform(uploadAs("ghost", csv("a,b\n".getBytes()))).andExpect(status().isUnauthorized());
    verify(intake, never()).ingest(any());
  }

  @Test
  @DisplayName("R-1: a non-CSV upload is rejected with 400")
  void rejectsNonCsv() throws Exception {
    mvc.perform(uploadAs("admin1",
            new MockMultipartFile("file", "claims.xlsx", "application/vnd.ms-excel", new byte[] {1})))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.detail").exists());
    verify(intake, never()).ingest(any());
  }

  @Test
  @DisplayName("R-1: an empty upload is rejected with 400")
  void rejectsEmpty() throws Exception {
    mvc.perform(uploadAs("admin1", csv(new byte[0]))).andExpect(status().isBadRequest());
  }

  @Test
  @DisplayName("R-1: an oversized upload is rejected with 400")
  void rejectsOversized() throws Exception {
    byte[] big = new byte[IntakeController.MAX_UPLOAD_BYTES + 1];
    mvc.perform(uploadAs("admin1", csv(big))).andExpect(status().isBadRequest());
    verify(intake, never()).ingest(any());
  }

  @Test
  @DisplayName("R-1.4: Camunda unavailable -> 503, caller retries")
  void processStartFailureIs503() throws Exception {
    when(intake.ingest(any())).thenThrow(new ProcessStartException("Camunda unavailable", new RuntimeException()));

    mvc.perform(uploadAs("admin1", csv("a,b\n".getBytes()))).andExpect(status().isServiceUnavailable());
  }
}
