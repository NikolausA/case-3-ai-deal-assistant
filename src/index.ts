import express, { Request, Response } from "express";
import dotenv from "dotenv";
import { analyzeMessages } from "./services/aiAnalyzer";

dotenv.config();

const app = express();
const PORT = process.env.PORT ?? "3000";

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

interface DealAnalyzeBody {
  dealId: string | number;
  messages: string[];
}

app.use(
  express.json({
    verify: (req: Request, _res: Response, buf: Buffer): void => {
      (req as RawBodyRequest).rawBody = buf;
    },
  }),
);

app.post(
  "/webhooks/deal-analyze",
  async (
    req: Request<unknown, unknown, DealAnalyzeBody>,
    res: Response,
  ): Promise<void> => {
    const { dealId, messages } = req.body;

    if (dealId === undefined || dealId === null || !Array.isArray(messages)) {
      res
        .status(400)
        .json({ error: "dealId and messages (string[]) are required" });
      return;
    }

    try {
      const analysis = await analyzeMessages(messages);

      if (process.env.DRY_RUN === "true") {
        res.status(200).json({
          dealId,
          dryRun: true,
          analysis,
        });
        return;
      }

      const webhookUrl = process.env.BITRIX24_WEBHOOK_URL;
      if (!webhookUrl) {
        res
          .status(500)
          .json({ error: "BITRIX24_WEBHOOK_URL is not configured" });
        return;
      }

      const baseUrl = webhookUrl.endsWith("/") ? webhookUrl : `${webhookUrl}/`;
      const comment = [
        `AI-сводка: ${analysis.summary}`,
        `Бюджет: ${analysis.budget ?? "не указан"}`,
        `Следующий шаг: ${analysis.nextStep}`,
      ].join("\n");

      const crmResponse = await fetch(`${baseUrl}crm.deal.update.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          id: dealId,
          fields: {
            COMMENTS: comment,
          },
        }),
      });

      if (!crmResponse.ok) {
        res.status(502).json({
          error: `Bitrix24 crm.deal.update failed: ${crmResponse.status}`,
        });
        return;
      }

      res.status(200).json({
        dealId,
        dryRun: false,
        analysis,
      });
    } catch (error) {
      console.error("Deal analysis failed:", error);
      res.status(502).json({ error: "AI analysis failed" });
    }
  },
);

app.listen(Number(PORT), () => {
  console.log(`Server listening on port ${PORT}`);
});
