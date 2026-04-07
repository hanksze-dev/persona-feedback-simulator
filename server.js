/**
 * Express server: static files from public/, API routes, CORS, env from .env
 */
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import OpenAI from "openai";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Validates POST /api/simulate JSON body.
 * @returns {string|null} Error message or null if valid.
 */
function validateSimulateBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "Request body must be a JSON object.";
  }
  const { productIdea, personas } = body;
  if (
    productIdea === undefined ||
    productIdea === null ||
    String(productIdea).trim() === ""
  ) {
    return "productIdea is required and must be a non-empty string.";
  }
  if (!Array.isArray(personas) || personas.length !== 5) {
    return "personas must be an array of exactly 5 objects, each with name, role, and concern.";
  }
  for (let i = 0; i < 5; i++) {
    const p = personas[i];
    if (!p || typeof p !== "object" || Array.isArray(p)) {
      return `personas[${i}] must be an object with name, role, and concern.`;
    }
    for (const key of ["name", "role", "concern"]) {
      const v = p[key];
      if (v === undefined || v === null || String(v).trim() === "") {
        return `personas[${i}].${key} is required and must be a non-empty string.`;
      }
    }
  }
  return null;
}

function buildSystemPrompt() {
  return `You generate realistic, conversational debates between five distinct user personas about a product idea.

Your output must be a single JSON object (no markdown) with exactly these keys:
- "debate": an array of turns. Each turn is { "speaker": string, "message": string }. Use each persona's name as speaker when they talk.
- "synthesis": a string with a brief synthesis of key tensions, tradeoffs, and insights from the debate.

Rules for the debate:
- Each of the five personas must speak 2-3 times total (not necessarily consecutive).
- Show genuine disagreement, different priorities, and realistic concerns based on their roles and stated key concerns.
- Keep dialogue natural and concise (not lecturing).
- End the debate portion before you write the synthesis; the synthesis should summarize the arc of disagreement and what it implies for the product idea.`;
}

function buildUserPrompt(productIdea, personas) {
  const lines = personas.map(
    (p, i) =>
      `${i + 1}. ${p.name} - Role/background: ${p.role}. Key concern: ${p.concern}.`
  );
  return `Product idea to debate:\n${String(productIdea).trim()}\n\nThe five personas:\n${lines.join("\n")}\n\nProduce the JSON object as specified.`;
}

try {
  dotenv.config();

  const app = express();
  const PORT = 3001;

  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  app.use(cors());
  app.use(express.json());
  app.use(express.static(path.join(__dirname, "public")));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.post("/api/simulate", async (req, res) => {
    try {
      const validationError = validateSimulateBody(req.body);
      if (validationError) {
        console.error("[simulate] validation failed:", validationError, {
          bodyKeys: req.body && typeof req.body === "object" ? Object.keys(req.body) : [],
        });
        return res.status(400).json({ error: validationError });
      }

      const { productIdea, personas } = req.body;

      if (!process.env.OPENAI_API_KEY?.trim()) {
        console.error("[simulate] missing OPENAI_API_KEY");
        return res.status(500).json({
          error: "Server configuration error",
          details: "OPENAI_API_KEY is not set or is empty.",
        });
      }

      const systemPrompt = buildSystemPrompt();
      const userPrompt = buildUserPrompt(productIdea, personas);

      // Chat Completions API (OpenAI Node SDK) - structured JSON via response_format
      const completion = await openai.chat.completions.create({
        model: "gpt-4.1-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
      });

      const raw = completion.choices[0]?.message?.content;
      if (!raw || typeof raw !== "string") {
        console.error("[simulate] empty or invalid completion content", {
          choicesLength: completion.choices?.length,
        });
        return res.status(500).json({
          error: "Empty response from the model",
          details: "No message content in the chat completion response.",
        });
      }

      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (parseErr) {
        console.error("[simulate] JSON parse failed", {
          snippet: raw.slice(0, 300),
          err: parseErr,
        });
        return res.status(500).json({
          error: "Failed to parse model response as JSON",
          details:
            parseErr instanceof Error ? parseErr.message : String(parseErr),
        });
      }

      if (!Array.isArray(parsed.debate) || typeof parsed.synthesis !== "string") {
        console.error("[simulate] unexpected JSON shape", {
          hasDebate: Array.isArray(parsed.debate),
          synthesisType: typeof parsed.synthesis,
        });
        return res.status(500).json({
          error: "Invalid structured output from model",
          details: 'Expected keys "debate" (array) and "synthesis" (string).',
        });
      }

      for (const turn of parsed.debate) {
        if (
          !turn ||
          typeof turn !== "object" ||
          typeof turn.speaker !== "string" ||
          typeof turn.message !== "string"
        ) {
          console.error("[simulate] invalid debate turn", { turn });
          return res.status(500).json({
            error: "Invalid debate entries",
            details: 'Each debate item must be { "speaker": string, "message": string }.',
          });
        }
      }

      return res.json({
        debate: parsed.debate,
        synthesis: parsed.synthesis,
      });
    } catch (err) {
      const rawStatus = err?.status ?? err?.response?.status;
      const httpStatus =
        typeof rawStatus === "number" ? rawStatus : undefined;
      const msg =
        err?.message ||
        (err instanceof Error ? err.message : "Simulation failed");
      console.error("[simulate] handler error", {
        message: msg,
        status: httpStatus,
        code: err?.code,
        type: err?.type,
      });

      if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
        return res.status(httpStatus).json({
          error: "Request to the AI service was rejected",
          details: msg,
        });
      }

      return res.status(500).json({
        error: "The simulation could not be completed. Please try again.",
        details: msg,
      });
    }
  });

  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
} catch (err) {
  console.error("Failed to start server:", err);
  process.exit(1);
}
