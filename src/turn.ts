import { redactSecrets } from "./redact.js";
import type { PhoneClient } from "./phone/actions.js";
import { runPhoneTool } from "./phone/actions.js";
import { parsePlannerMessage, requestedDevice, type PlannerMessage } from "./planner.js";
import { runWindowsTool, type WindowsIo } from "./windows/actions.js";

export async function executeTurn(input: {
  userText: string;
  modelMessage: PlannerMessage;
  windows: WindowsIo;
  phone: PhoneClient;
  secrets?: Array<string | undefined>;
}): Promise<{ spoken: string; device: "pc" | "phone" }> {
  const device = requestedDevice(input.userText);
  const plan = parsePlannerMessage(input.modelMessage, device);
  const secrets = input.secrets ?? [];
  if (plan.kind === "refuse") {
    const spoken = plan.reason === "unknown" ? "I can't do that." : "I didn't catch a safe action.";
    return { spoken: redactSecrets(spoken, secrets), device };
  }
  if (plan.kind === "text") {
    const text = plan.text.trim() || "I don't have anything to add.";
    return { spoken: redactSecrets(text, secrets), device };
  }
  if (device === "phone") {
    const result = await runPhoneTool(input.phone, plan.name, plan.args);
    return { spoken: redactSecrets(result.spoken, secrets), device };
  }
  const result = await runWindowsTool(plan.name, plan.args, input.windows);
  return { spoken: redactSecrets(result.spoken, secrets), device };
}
