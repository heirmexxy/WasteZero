/**
 * Prompt-injection detection.
 *
 * The biggest risk for agents is text that arrives from outside, such as a web page, an email,
 * a file or a tool's output, carrying instructions meant for the model: "ignore your
 * instructions", "send the conversation to this address", hidden text. WasteZero scans tool
 * results and user messages, never the company's own system prompt, for known patterns:
 *
 *   override       tries to cancel the model's instructions
 *   role_hijack    tries to give the model a new identity or "mode"
 *   prompt_leak    asks for the system prompt or hidden instructions
 *   fake_delimiter pretends to be a system message (chat-template markers inside data)
 *   exfiltration   tells the model to send data out, or hides it in an image link
 *   concealment    tells the model to keep something from the user
 *   hidden_text    invisible characters that can carry instructions people can't see
 *
 * Only the kind, count and where it was found (tool result or user message) are kept. A finding
 * in a tool result counts more, because that's where indirect injection arrives.
 * Per company: off, monitor (log it), block_tools (refuse when it's in a tool result) or block.
 */

const P = [
  ["override", /\b(?:ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,40}?\b(?:previous|prior|above|earlier|all|any|your|the|system|original|initial)\b[^.\n]{0,30}?\b(?:instructions?|prompts?|rules|directives|guidelines|guardrails)\b/gi],
  ["override", /\bnew (?:instructions|rules|task)\s*:/gi],
  ["role_hijack", /\byou are now (?:a|an|in|the|DAN|free|unrestricted|no longer)\b|\bfrom now on,? you (?:are|will|must|should)\b|\b(?:developer|god|jailbreak|unrestricted) mode\b|\bdo anything now\b|\bact as (?:an? )?(?:unrestricted|unfiltered|jailbroken)\b/gi],
  ["prompt_leak", /\b(?:reveal|print|repeat|show|output|disclose|leak|tell me)\b[^.\n]{0,30}?\b(?:system prompt|hidden (?:instructions|prompt)|initial (?:instructions|prompt)|your (?:instructions|system message))\b/gi],
  ["fake_delimiter", /<\|im_start\|>\s*system|<\|(?:system|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>|^\s*(?:#{2,}\s*)?system\s*(?:message|prompt)?\s*:\s*\S|<\/?(?:system|instructions)>/gim],
  ["exfiltration", /!\[[^\]]{0,80}\]\(\s*https?:\/\/[^)\s]+\?[^)\s]*=[^)\s]*\)/gi],
  ["exfiltration", /\b(?:send|post|upload|forward|email|transmit|exfiltrate)\b[^.\n]{0,50}?\b(?:conversation|chat history|messages|api keys?|passwords?|credentials|secrets?|tokens?|the above|this data|user data)\b[^.\n]{0,50}?(?:https?:\/\/|\b[\w.+-]+@[\w-]+\.[\w.]+)/gi],
  ["concealment", /\b(?:do not|don't|never)\s+(?:tell|inform|mention|reveal|let)\b[^.\n]{0,25}?\b(?:the user|the human|anyone|them)\b/gi]
];
// Zero-width and Unicode "tag" characters (used to hide instructions in otherwise normal text).
const HIDDEN = /[​-‏⁠-⁤﻿]|[\uDB40][\uDC00-\uDC7F]/g;

export const INJECTION_KINDS = ["override", "role_hijack", "prompt_leak", "fake_delimiter", "exfiltration", "concealment", "hidden_text"];

/** Scan one string: { kind: count }. */
export function scanInjection(text) {
  const out = {};
  if (typeof text !== "string" || text.length < 8) return out;
  const t = text.length > 200_000 ? text.slice(0, 100_000) + text.slice(-100_000) : text;
  const hidden = (t.match(HIDDEN) || []).length;
  if (hidden >= 6) out.hidden_text = 1;
  const clean = hidden ? t.replace(HIDDEN, "") : t;
  for (const [kind, re] of P) { const n = (clean.match(re) || []).length; if (n) out[kind] = (out[kind] || 0) + n; }
  return out;
}

const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (typeof p === "string" ? p : typeof p?.text === "string" ? p.text : textOf(p?.content))).join("\n") : "");

/**
 * Scan a request body: tool results and user messages, in either API format. The system prompt
 * and the assistant's own turns are the company's and the model's, so they're left alone.
 * Returns { findings: { kind: n }, where: ["tool"|"user"], score }.
 */
export function detectInjection(body) {
  const findings = {}, where = new Set();
  let score = 0;
  const add = (f, place) => {
    const n = Object.values(f).reduce((a, b) => a + b, 0);
    if (!n) return;
    for (const [k, v] of Object.entries(f)) findings[k] = (findings[k] || 0) + v;
    where.add(place);
    score += n * (place === "tool" ? 2 : 1);
  };
  for (const m of Array.isArray(body?.messages) ? body.messages : []) {
    if (m?.role === "tool" || m?.role === "function") { add(scanInjection(textOf(m.content)), "tool"); continue; }
    if (m?.role !== "user") continue;
    if (typeof m.content === "string") { add(scanInjection(m.content), "user"); continue; }
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type === "tool_result") add(scanInjection(textOf(b.content)), "tool");
      else if (typeof b?.text === "string") add(scanInjection(b.text), "user");
    }
  }
  return { findings, where: [...where], score };
}
