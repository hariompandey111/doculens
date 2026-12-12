import { Router } from "express";
import { z } from "zod";
import { currentUser } from "../auth/sessions.js";
import { CHAT_MODELS } from "../config.js";
import { checkApiKey } from "../llm/openrouter.js";
import { requestPendingSummaries } from "../services/documents.js";
import { getUser, removeApiKey, saveApiKey, setChatModel, toUserDTO } from "../services/users.js";

export const settingsRouter = Router();

settingsRouter.get("/models", (_req, res) => {
  res.json({ models: CHAT_MODELS });
});

/** Bring your own key: checked against OpenRouter, then stored encrypted. Never sent back. */
settingsRouter.put("/api-key", async (req, res) => {
  const { apiKey } = z.object({ apiKey: z.string().trim().min(20, "That does not look like an OpenRouter key.").max(300) }).parse(req.body);
  const me = currentUser(req);
  await checkApiKey(apiKey);
  await saveApiKey(me.id, apiKey);
  // Documents uploaded before the key existed can now get their summaries.
  await requestPendingSummaries(me.id);
  res.json({ user: toUserDTO(await getUser(me.id)) });
});

settingsRouter.delete("/api-key", async (req, res) => {
  const me = currentUser(req);
  await removeApiKey(me.id);
  res.json({ user: toUserDTO(await getUser(me.id)) });
});

settingsRouter.put("/model", async (req, res) => {
  const { model } = z.object({ model: z.string() }).parse(req.body);
  const me = currentUser(req);
  await setChatModel(me.id, model);
  res.json({ user: toUserDTO(await getUser(me.id)) });
});
