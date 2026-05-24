import type { IProcessor } from "./processor.interface";
import { ProcessorNotFoundError } from "../utils/errors";

export class ProcessorRegistry {
    private readonly processors = new Map<string, IProcessor>();

    register(jobType: string, processor: IProcessor): void {
        this.processors.set(jobType, processor);
    }

    get(jobType: string): IProcessor {
        const processor = this.processors.get(jobType);
        if (!processor) {
            throw new ProcessorNotFoundError(jobType);
        }
        return processor;
    }

    has(jobType: string): boolean {
        return this.processors.has(jobType);
    }

    registeredTypes(): string[] {
        return Array.from(this.processors.keys());
    }
}
