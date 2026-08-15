# Example reference page

Replace this with your own reference material. It exists to show the shape.

## What belongs here rather than in a tool

| Put it in the KB | Make it a tool |
|---|---|
| Lookup tables, unit conversions, constants | Live queries against changing data |
| Domain rules, formulas, clinical guidelines | Deterministic computation over user input |
| Catalogs and identifiers the model picks from | Anything needing credentials or a database |
| Output templates and schemas | Actions with side effects |

The test: **does the answer change between requests?** If no, it is reference — publish it. If yes, it is a tool.

## Structure that reads well

Lead with the conclusion. A model scanning a page benefits from the same thing a
human skimming does — the rule first, the derivation second.

Use tables for anything with repeating structure. They survive summarization far
better than prose.

### Worked example

Show at least one. A single concrete example does more to prevent misuse than
three paragraphs describing the rule.

```
Input:   value=5, from=km, to=mi
Factor:  1000 / 1609.344 = 0.621371
Output:  3.1069 mi
```

## Keep pages small and single-topic

One concern per page. The model fetches whole pages, so a 3,000-line
kitchen-sink document wastes context on everything it didn't need — which is
exactly the cost the KB pattern exists to avoid.
