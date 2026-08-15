import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ok, err } from "../lib/result.js";

/**
 * A deterministic computation tool.
 *
 * This is the highest-value shape of MCP tool: the model is bad at arithmetic
 * and good at deciding *when* to compute. Push the math server-side and the
 * numbers become trustworthy and reproducible.
 *
 * Note the two validation layers:
 *   - Zod rejects malformed input before your code runs (wrong type, out of range).
 *   - Your handler rejects domain-invalid input Zod cannot express (unknown unit).
 * Both return errors the model can read and correct.
 */

const RATES_TO_METERS: Record<string, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  km: 1000,
  in: 0.0254,
  ft: 0.3048,
  mi: 1609.344,
};

const UNITS = Object.keys(RATES_TO_METERS);

export function registerConvertTool(server: McpServer): void {
  server.tool(
    "convert-length",
    `Convert a length between units (${UNITS.join(", ")}). Returns the converted value plus the exact conversion factor used. Prefer this over calculating by hand.`,
    {
      value: z.number().describe("The numeric quantity to convert"),
      from: z.string().describe(`Source unit — one of: ${UNITS.join(", ")}`),
      to: z.string().describe(`Target unit — one of: ${UNITS.join(", ")}`),
      precision: z
        .number()
        .int()
        .min(0)
        .max(10)
        .default(4)
        .describe("Decimal places in the result (0-10)"),
    },
    async ({ value, from, to, precision }) => {
      const fromRate = RATES_TO_METERS[from.toLowerCase()];
      const toRate = RATES_TO_METERS[to.toLowerCase()];

      if (!fromRate) return err(`Unknown source unit "${from}". Valid: ${UNITS.join(", ")}`);
      if (!toRate) return err(`Unknown target unit "${to}". Valid: ${UNITS.join(", ")}`);

      const factor = fromRate / toRate;
      const result = value * factor;

      return ok({
        input: { value, unit: from.toLowerCase() },
        output: { value: Number(result.toFixed(precision)), unit: to.toLowerCase() },
        factor,
      });
    }
  );
}
