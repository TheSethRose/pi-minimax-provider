/**
 * MiniMax Provider Extension for pi
 *
 * Registers MiniMax M-series models using the Anthropic-compatible API.
 * Handles OAuth token prefix stripping (oauth:/bearer: → plain key).
 *
 * Usage: /login minimax — prompts for your MiniMax API key.
 * API keys: https://www.minimaxi.com/user-center/basic-information/interface-key
 */

import { createAssistantMessageEventStream, calculateCost } from "@mariozechner/pi-ai";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import type { OAuthCredentials, OAuthLoginCallbacks } from "@mariozechner/pi-ai";

const MINIMAX_API_BASE = "https://api.minimax.io/anthropic";

const MODELS = [
	{
		id: "MiniMax-M2.7",
		name: "MiniMax M2.7",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.77, output: 3.08, cacheRead: 0.077, cacheWrite: 0.96 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
	{
		id: "MiniMax-M2.7-highspeed",
		name: "MiniMax M2.7 (Highspeed)",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.77, output: 3.08, cacheRead: 0.077, cacheWrite: 0.96 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
	{
		id: "MiniMax-M2.5",
		name: "MiniMax M2.5",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.5, output: 2.0, cacheRead: 0.05, cacheWrite: 0.625 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
	{
		id: "MiniMax-M2.5-highspeed",
		name: "MiniMax M2.5 (Highspeed)",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.5, output: 2.0, cacheRead: 0.05, cacheWrite: 0.625 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
	{
		id: "MiniMax-M2.1",
		name: "MiniMax M2.1",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.2, output: 0.8, cacheRead: 0.02, cacheWrite: 0.25 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
	{
		id: "MiniMax-M2.1-highspeed",
		name: "MiniMax M2.1 (Highspeed)",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.2, output: 0.8, cacheRead: 0.02, cacheWrite: 0.25 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
	{
		id: "MiniMax-M2",
		name: "MiniMax M2",
		reasoning: true,
		input: ["text"],
		cost: { input: 0.3, output: 1.2, cacheRead: 0.03, cacheWrite: 0.375 },
		contextWindow: 204800,
		maxTokens: 16384,
	},
];

function mapStopReason(reason: string) {
	switch (reason) {
		case "end_turn":
		case "stop_sequence":
			return "stop";
		case "max_tokens":
			return "length";
		case "tool_use":
			return "toolUse";
		default:
			return "stop";
	}
}

/** Strip oauth:/bearer: prefix that pi's OAuth flow prepends to stored tokens. */
function resolveApiKey(raw: string): string {
	if (raw.startsWith("oauth:")) return raw.slice(6);
	if (raw.startsWith("bearer:")) return raw.slice(7);
	return raw;
}

function streamMiniMax(model: any, context: any, options?: any) {
	const stream = createAssistantMessageEventStream();
	(async () => {
		const output: any = {
			role: "assistant",
			content: [],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: Date.now(),
		};
		try {
			const messages: any[] = [];
			if (context.systemPrompt) {
				messages.push({ role: "system", content: context.systemPrompt });
			}
			for (const msg of context.messages) {
				if (msg.role === "user") {
					if (typeof msg.content === "string") {
						messages.push({ role: "user", content: msg.content });
					} else {
						const content = msg.content
							.map((block: any) => {
								if (block.type === "text") return { type: "text", text: block.text };
								if (block.type === "image") {
									return {
										type: "image",
										source: { type: "base64", media_type: block.mimeType, data: block.data },
									};
								}
								return null;
							})
							.filter(Boolean);
						messages.push({ role: "user", content });
					}
				} else if (msg.role === "assistant") {
					const content: any[] = [];
					for (const block of msg.content) {
						if (block.type === "text" && block.text.trim()) {
							content.push({ type: "text", text: block.text });
						} else if (block.type === "thinking" && block.thinking.trim()) {
							content.push({
								type: "thinking",
								thinking: block.thinking,
								signature: block.thinkingSignature || "",
							});
						} else if (block.type === "toolCall") {
							content.push({
								type: "tool_use",
								id: block.id,
								name: block.name,
								input: block.arguments,
							});
						}
					}
					if (content.length > 0) messages.push({ role: "assistant", content });
				} else if (msg.role === "toolResult") {
					const content = msg.content
						.map((block: any) => {
							if (block.type === "text") return { type: "text", text: block.text };
							if (block.type === "image") {
								return {
									type: "image",
									source: { type: "base64", media_type: block.mimeType, data: block.data },
								};
							}
							return null;
						})
						.filter(Boolean);
					messages.push({
						role: "user",
						content: [
							{
								type: "tool_result",
								tool_use_id: msg.toolCallId,
								content: content.length > 0 ? content : [{ type: "text", text: "" }],
								is_error: msg.isError,
							},
						],
					});
				}
			}

			const tools = context.tools?.map((tool: any) => ({
				name: tool.name,
				description: tool.description,
				input_schema: {
					type: "object",
					properties: tool.parameters?.properties || {},
					required: tool.parameters?.required || [],
				},
			}));

			const body: any = {
				model: model.id,
				messages,
				max_tokens: options?.maxTokens || Math.floor(model.maxTokens / 2),
				stream: true,
			};
			if (tools && tools.length > 0) body.tools = tools;

			if (options?.reasoning && model.reasoning) {
				const defaultBudgets: Record<string, number> = {
					minimal: 1024,
					low: 4096,
					medium: 10240,
					high: 20480,
					xhigh: 32768,
				};
				const reasoning = options.reasoning;
				const customBudget = options.thinkingBudgets?.[reasoning];
				body.thinking = {
					type: "enabled",
					budget_tokens: customBudget ?? defaultBudgets[reasoning] ?? 10240,
				};
			}

			const apiKey = resolveApiKey(options?.apiKey || process.env.MINIMAX_API_KEY || "");
			const baseUrl = model.baseUrl || MINIMAX_API_BASE;
			const response = await fetch(`${baseUrl}/v1/messages`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${apiKey}`,
					"anthropic-version": "2023-06-01",
					"Content-Type": "application/json",
				},
				body: JSON.stringify(body),
				signal: options?.signal,
			});

			if (!response.ok) {
				const errorText = await response.text();
				throw new Error(`MiniMax API error: ${response.status} ${errorText}`);
			}
			if (!response.body) throw new Error("No response body");

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			let currentEventType = "";
			stream.push({ type: "start", partial: output });

			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split("\n");
				buffer = lines.pop() || "";
				for (const line of lines) {
					if (line.startsWith("event: ")) {
						currentEventType = line.slice(7).trim();
					} else if (line.startsWith("data: ")) {
						const data = line.slice(6);
						if (data === "[DONE]") continue;
						try {
							const event = JSON.parse(data);
							const eventType = currentEventType || event.type;
							currentEventType = "";
							if (eventType === "message_start" || event.type === "message_start") {
								output.usage.input = event.message?.usage?.input_tokens || 0;
							} else if (eventType === "content_block_start") {
								if (event.content_block?.type === "text") {
									output.content.push({ type: "text", text: "" });
									stream.push({ type: "text_start", contentIndex: output.content.length - 1, partial: output });
								} else if (event.content_block?.type === "thinking") {
									output.content.push({ type: "thinking", thinking: "", thinkingSignature: "" });
									stream.push({ type: "thinking_start", contentIndex: output.content.length - 1, partial: output });
								} else if (event.content_block?.type === "tool_use") {
									const toolCall = {
										type: "toolCall",
										id: event.content_block.id,
										name: event.content_block.name,
										arguments: {},
									};
									output.content.push(toolCall);
									stream.push({ type: "toolcall_start", contentIndex: output.content.length - 1, partial: output });
								}
							} else if (eventType === "content_block_delta") {
								const idx = event.index ?? output.content.length - 1;
								const block = output.content[idx];
								if (event.delta?.type === "text_delta" && block?.type === "text") {
									block.text += event.delta.text;
									stream.push({ type: "text_delta", contentIndex: idx, delta: event.delta.text, partial: output });
								} else if (event.delta?.type === "thinking_delta" && block?.type === "thinking") {
									block.thinking += event.delta.thinking;
									stream.push({ type: "thinking_delta", contentIndex: idx, delta: event.delta.thinking, partial: output });
								} else if (event.delta?.type === "input_json_delta" && block?.type === "toolCall") {
									const tcBlock = block as any;
									tcBlock.partialJson = (tcBlock.partialJson || "") + event.delta.partial_json;
									try { tcBlock.arguments = JSON.parse(tcBlock.partialJson); } catch {}
									stream.push({ type: "toolcall_delta", contentIndex: idx, delta: event.delta.partial_json, partial: output });
								}
							} else if (eventType === "content_block_stop") {
								const idx = event.index ?? output.content.length - 1;
								const block = output.content[idx];
								if (block?.type === "toolCall") delete (block as any).partialJson;
							} else if (eventType === "message_delta") {
								if (event.delta?.stop_reason) output.stopReason = mapStopReason(event.delta.stop_reason);
								if (event.usage) {
									output.usage.output = event.usage.output_tokens || 0;
									output.usage.totalTokens =
										output.usage.input +
										output.usage.output +
										(event.usage.cache_read_input_tokens || 0) +
										(event.usage.cache_creation_input_tokens || 0);
								}
							} else if (eventType === "message_stop") {
								output.usage.totalTokens = output.usage.input + output.usage.output;
							}
						} catch {}
					}
				}
			}

			calculateCost(model, output.usage);
			stream.push({ type: "done", reason: output.stopReason, message: output });
			stream.end();
		} catch (error) {
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = error instanceof Error ? error.message : JSON.stringify(error);
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end();
		}
	})();
	return stream;
}

export default function (pi: ExtensionAPI) {
	pi.registerProvider("minimax", {
		baseUrl: MINIMAX_API_BASE,
		api: "anthropic-messages",
		models: MODELS.map(({ id, name, reasoning, input, cost, contextWindow, maxTokens }) => ({
			id,
			name,
			reasoning,
			input,
			cost,
			contextWindow,
			maxTokens,
		})),
		streamSimple: streamMiniMax,
		oauth: {
			name: "MiniMax",
			async login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
				const apiKey = await callbacks.onPrompt({
					message: "Enter your MiniMax API key (from https://www.minimaxi.com/user-center/basic-information/interface-key):",
				});
				return {
					access: apiKey.trim(),
					refresh: "",
					expires: Date.now() + 365 * 24 * 60 * 60 * 1000,
				};
			},
			async refreshToken(credentials: OAuthCredentials): Promise<OAuthCredentials> {
				return credentials;
			},
			getApiKey(credentials: OAuthCredentials): string {
				return credentials.access;
			},
		},
	});
}
