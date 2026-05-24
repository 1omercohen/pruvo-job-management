import { z } from "zod";
import type { IProcessor } from "./processor.interface";
import type { Job, JobResult, WebhookResult } from "../types/job.types";
import { ValidationError } from "../utils/errors";

const webhookPayloadSchema = z.object({
    url: z.string().url("url must be a valid URL"),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("POST"),
    headers: z.record(z.string()).optional().default({}),
    body: z.unknown().optional(),
});

export class WebhookProcessor implements IProcessor {
    async process(job: Job): Promise<JobResult> {
        const parsed = webhookPayloadSchema.safeParse(job.payload);
        if (!parsed.success) {
            const issues = parsed.error.issues.map((i) => i.message).join("; ");
            throw new ValidationError(`Invalid webhook payload: ${issues}`);
        }

        const { url, method, headers, body } = parsed.data;

        const requestInit: RequestInit = {
            method,
            headers: {
                "Content-Type": "application/json",
                "X-Job-Id": job.id,
                ...headers,
            },
        };

        if (body !== undefined && method !== "GET") {
            requestInit.body = JSON.stringify(body);
        }

        const startedAt = Date.now();
        const response = await fetch(url, requestInit);
        const durationMs = Date.now() - startedAt;

        const responseBody = await response.text();

        if (!response.ok) {
            throw new Error(
                `Webhook delivery failed: HTTP ${response.status} from ${url} — ${responseBody.slice(0, 200)}`,
            );
        }

        const result: WebhookResult = {
            statusCode: response.status,
            body: responseBody,
            durationMs,
        };

        return result as unknown as JobResult;
    }
}
