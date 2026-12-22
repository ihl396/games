import type { FullResult, Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';

export default class LegibleReporter implements Reporter {
  onStepEnd(test: TestCase, _result: TestResult, step: TestStep) {
    if (step.error && step.category === 'test.step') console.error(`\nFAILING STEP [${test.parent.project()?.name}] ${test.title}\n${step.titlePath().join(' > ')}\n${step.error.message ?? step.error.value}`);
  }
  onTestEnd(test: TestCase, result: TestResult) {
    console.log(`${result.status.toUpperCase()} [${test.parent.project()?.name}] ${test.title} (${(result.duration / 1000).toFixed(1)}s)`);
    for (const error of result.errors) console.error(error.message ?? error.value);
    for (const attachment of result.attachments) {
      if (attachment.contentType === 'text/plain' && attachment.body) console.error(attachment.body.toString());
      else if (attachment.path) console.log(`${attachment.name}: ${attachment.path}`);
    }
  }
  onError(error: { message?: string; stack?: string }) { console.error(error.stack ?? error.message); }
  onEnd(result: FullResult) { console.log(`E2E ${result.status.toUpperCase()} — total runtime ${(result.duration / 1000).toFixed(1)}s`); }
}
