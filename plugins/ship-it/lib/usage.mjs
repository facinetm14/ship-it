export function measuredTokens(usage, engine) {
  if (!usage) return undefined;
  const { input_tokens, output_tokens } = usage;
  const counts = [input_tokens, output_tokens];
  if (engine === "claude") {
    counts.push(
      usage.cache_creation_input_tokens ?? 0,
      usage.cache_read_input_tokens ?? 0,
    );
  }
  if (!counts.every((count) => Number.isSafeInteger(count) && count >= 0))
    return undefined;
  const total = counts.reduce((sum, count) => sum + count, 0);
  return Number.isSafeInteger(total) ? total : undefined;
}

export function estimateTextTokens(prompt, result) {
  const text = typeof result === "string" ? result : JSON.stringify(result);
  if (text === undefined) return undefined;
  return Math.ceil((Buffer.byteLength(prompt) + Buffer.byteLength(text)) / 4);
}

export function recordUsage(state, stage, usage, requestId) {
  state.usage ??= [];
  if (requestId && state.usage.some((entry) => entry.requestId === requestId))
    return;
  const entry = { stage, ...usage, requestId };
  state.usage.push(entry);
  return entry;
}

export function usageReport(entries = []) {
  const stages = new Map();
  let total = 0;
  let measured = 0;
  let inputTotal = 0;
  let outputTotal = 0;
  let splitReports = 0;
  let cachedTotal = 0;
  let cachedReports = 0;
  let cacheWriteTotal = 0;
  let cacheWriteReports = 0;
  let reasoningTotal = 0;
  let reasoningReports = 0;
  let estimatedTotal = 0;
  let estimated = 0;
  let missing = 0;
  const incomplete = entries.filter(({ outcome }) => outcome === "failed" || outcome === "unsubmitted").length;
  const format = (count) => count.toLocaleString("en-US");
  for (const { stage, tokens, output, cached, cacheWrite, reasoning, estimate } of entries) {
    if (!stages.has(stage))
      stages.set(stage, { tokens: 0, measured: 0, estimate: 0, estimated: 0, missing: 0 });
    const row = stages.get(stage);
    if (tokens !== undefined) {
      row.tokens += tokens;
      row.measured++;
      total += tokens;
      measured++;
      if (output !== undefined) {
        inputTotal += tokens - output;
        outputTotal += output;
        splitReports++;
      }
      if (cached !== undefined) {
        cachedTotal += cached;
        cachedReports++;
      }
      if (cacheWrite !== undefined) {
        cacheWriteTotal += cacheWrite;
        cacheWriteReports++;
      }
      if (reasoning !== undefined) {
        reasoningTotal += reasoning;
        reasoningReports++;
      }
    } else if (estimate !== undefined) {
      row.estimate += estimate;
      row.estimated++;
      estimatedTotal += estimate;
      estimated++;
    } else {
      row.missing++;
      missing++;
    }
  }
  return [
    "### Stage agent token usage",
    "",
    `- **Measured total:** ${measured ? format(total) + ` across ${measured} stage calls` : "Unavailable"}`,
    `- **Measurement coverage:** ${measured} / ${entries.length} recorded stage calls`,
    ...(incomplete ? [`- **Failed or unsubmitted attempts:** ${incomplete}, counted up to the last available sample`] : []),
    ...(splitReports ? [`- **Input / output:** ${format(inputTotal)} / ${format(outputTotal)} across ${splitReports} stage calls`] : []),
    ...(cachedReports ? [`- **Cached input included in the total:** ${format(cachedTotal)} across ${cachedReports} stage calls`] : []),
    ...(cacheWriteReports ? [`- **Cache writes included in input:** ${format(cacheWriteTotal)} across ${cacheWriteReports} stage calls`] : []),
    ...(reasoningReports ? [`- **Reasoning included in output:** ${format(reasoningTotal)} across ${reasoningReports} stage calls`] : []),
    ...(estimated ? [`- **Estimated prompt and result text:** ≈${format(estimatedTotal)} across ${estimated} stage calls`] : []),
    ...(missing ? [`- **Without usage data:** ${missing} stage calls`] : []),
    ...Array.from(stages, ([stage, row]) => {
      const counts = [];
      if (row.measured) counts.push(`${format(row.tokens)} measured`);
      if (row.estimated) counts.push(`≈${format(row.estimate)} estimated for prompt and result text`);
      if (row.missing) counts.push(`${row.missing} without usage data`);
      return `- **${stage}:** ${counts.join(", ")}`;
    }),
    "",
    "Host measurements count input on each model call, including tool results and repeated context sent to the model. Output includes reasoning. These totals cover stage agents.",
    ...(estimated ? ["The text estimate uses one token per four UTF-8 bytes of the request and result. Full model usage for these calls is unknown."] : []),
  ];
}

export function usageFor(usage, engine, prompt, result) {
  const tokens = measuredTokens(usage, engine);
  if (tokens === undefined) return { estimate: estimateTextTokens(prompt, result) };
  const cached = engine === "claude" ? usage.cache_read_input_tokens : usage.cached_input_tokens;
  const { output_tokens: output } = usage;
  const cacheWrite = engine === "claude" ? usage.cache_creation_input_tokens : usage.cache_write_input_tokens;
  const reasoning = usage.reasoning_output_tokens ?? usage.output_tokens_details?.thinking_tokens ??
    usage.output_tokens_details?.reasoning_tokens;
  return {
    tokens,
    output,
    cached: Number.isSafeInteger(cached) && cached >= 0 && cached <= tokens - output ? cached : undefined,
    cacheWrite: Number.isSafeInteger(cacheWrite) && cacheWrite >= 0 &&
      cacheWrite <= tokens - output - (cached ?? 0) ? cacheWrite : undefined,
    reasoning: Number.isSafeInteger(reasoning) && reasoning >= 0 && reasoning <= output ? reasoning : undefined,
  };
}
