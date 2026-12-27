import { z } from "zod";

export const AnalysisSchema = z.object({
  budget: z.number().nullable(),
  summary: z.string(),
  nextStep: z.string(),
});

export type Analysis = z.infer<typeof AnalysisSchema>;

function maskRussianPhone(text: string): string {
  return text.replace(
    /(\+7|8)\s*\(?\d{3}\)?[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}/g,
    (match) => {
      const digits = match.replace(/\D/g, "");
      if (digits.length <= 4) {
        return match.replace(/\d/g, "X");
      }
      const visible = digits.slice(-4);
      return "X".repeat(digits.length - visible.length) + visible;
    },
  );
}

function maskEmail(text: string): string {
  return text.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    (match) => {
      const atIndex = match.indexOf("@");
      const local = match.slice(0, atIndex);
      const domain = match.slice(atIndex);
      const maskedLocal =
        local.length <= 2
          ? "*".repeat(local.length)
          : local[0] + "*".repeat(local.length - 2) + local[local.length - 1];
      return maskedLocal + domain;
    },
  );
}

export function maskSensitiveData(text: string): string {
  return maskEmail(maskRussianPhone(text));
}

export async function analyzeMessages(messages: string[]): Promise<Analysis> {
  const apiKey = process.env.OMNIROUTE_API_KEY;
  if (!apiKey) {
    throw new Error("OMNIROUTE_API_KEY is not configured");
  }

  const maskedMessages = messages.map(maskSensitiveData);

  const response = await fetch("http://localhost:20128/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "ui-worker",
      messages: [
        {
          role: "system",
          content:
            'Return ONLY a flat JSON object with exact keys: {"budget": number | null, "summary": string, "nextStep": string}. No wrapper keys, no nested objects, no markdown. Keep masked phone placeholders as-is. Write summary and nextStep in Russian.',
        },
        {
          role: "user",
          content: `Проанализируйте сообщения сделки и верните JSON: ${JSON.stringify(maskedMessages)}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(`LLM API error: ${response.status} ${errorText}`);
  }

  const raw: unknown = await response.json();
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid LLM response: expected object");
  }

  const choices = (raw as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("Invalid LLM response: missing choices");
  }

  const first = choices[0];
  if (typeof first !== "object" || first === null) {
    throw new Error("Invalid LLM response: invalid choice");
  }

  const message = (first as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) {
    throw new Error("Invalid LLM response: invalid message");
  }

  const content = (message as { content?: unknown }).content;
  if (typeof content !== "string") {
    throw new Error("Invalid LLM response: content is not a string");
  }

  const cleaned = content
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  const withoutFences = content
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();

  const firstBrace = withoutFences.indexOf("{");
  const lastBrace = withoutFences.lastIndexOf("}");
  const jsonSlice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? withoutFences.slice(firstBrace, lastBrace + 1)
      : withoutFences;

  const parsedUnknown: unknown = JSON.parse(jsonSlice);
  console.log("Raw AI parsed JSON:", JSON.stringify(parsedUnknown));

  const root =
    typeof parsedUnknown === "object" && parsedUnknown !== null
      ? (parsedUnknown as Record<string, unknown>)
      : {};

  const nested =
    typeof root.analysis === "object" && root.analysis !== null
      ? (root.analysis as Record<string, unknown>)
      : typeof root.result === "object" && root.result !== null
        ? (root.result as Record<string, unknown>)
        : typeof root.data === "object" && root.data !== null
          ? (root.data as Record<string, unknown>)
          : root;

  const asRecord = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};

  const client = asRecord(nested.client);
  const manager = asRecord(nested.manager);

  const rawBudget =
    nested.budget ?? nested.budget_rub ?? client.budget ?? client.budget_rub;
  const budget =
    typeof rawBudget === "number" && Number.isFinite(rawBudget)
      ? rawBudget
      : typeof rawBudget === "string" && /^\d+$/.test(rawBudget.trim())
        ? Number(rawBudget.trim())
        : null;

  const normalized = {
    budget,
    summary:
      nested.summary ?? nested.description ?? nested.overview ?? client.request,
    nextStep:
      nested.nextStep ??
      nested.next_step ??
      nested.nextAction ??
      nested.action ??
      manager.response,
  };

  return AnalysisSchema.parse(normalized);
}
