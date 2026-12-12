package com.claimprocessing.process;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.camunda.client.CamundaClient;
import io.camunda.process.test.api.CamundaSpringProcessTest;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import com.claimprocessing.TestcontainersConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

/** R-5.1: one row per DMN rule, including the catch-all INCONCLUSIVE row (DEC-4). */
@SpringBootTest(properties = "camunda.client.worker.defaults.enabled=false") // path tests: mocked workers only
@Import(TestcontainersConfiguration.class)
@CamundaSpringProcessTest
class AutoVerifyRulesTest {

  @Autowired CamundaClient client;

  @ParameterizedTest(name = "{0}: amount={1}, days={2} -> {3}")
  @DisplayName("R-5.1: auto-verify decision tables")
  @CsvSource({
    // generic
    "auto-verify-generic,   50, 3,   APPROVED",
    "auto-verify-generic,  100, 3,   APPROVED",
    "auto-verify-generic,  101, 400, REJECTED",
    "auto-verify-generic,  500, 3,   INCONCLUSIVE",
    // insurance: late reporting first, then small amounts
    "auto-verify-insurance, 200, 120, REJECTED",
    "auto-verify-insurance, 800, 10,  APPROVED",
    "auto-verify-insurance, 5000, 10, INCONCLUSIVE",
    // expense
    "auto-verify-expense,  300, 10,  APPROVED",
    "auto-verify-expense,  300, 75,  REJECTED",
    "auto-verify-expense,  900, 10,  INCONCLUSIVE",
  })
  void decisionTable(String decisionId, int amount, int days, String expected) throws Exception {
    var response =
        client
            .newEvaluateDecisionCommand()
            .decisionId(decisionId)
            .variables(
                Map.of(
                    "ruleInputs",
                    Map.of("amount", amount, "currency", "EUR", "daysSinceIncident", days)))
            .send()
            .join();

    Map<?, ?> result = new ObjectMapper().readValue(response.getDecisionOutput(), Map.class);
    assertThat(result.get("decision")).isEqualTo(expected);
    assertThat((String) result.get("reason")).isNotBlank();
  }
}
