import type { RelayRequest } from "@browseriq/security/preview";

export type Prompt = Pick<RelayRequest, "operation" | "expiresAt"> & { id: string };

export function approvalGate(show: (prompt: Prompt | undefined) => void) {
  let pending: { id: string; decide: (allow: boolean) => void } | undefined;

  return {
    ask(request: RelayRequest, signal: AbortSignal): Promise<boolean> {
      const remaining = request.expiresAt - Date.now();
      if (pending || signal.aborted || remaining <= 0) return Promise.resolve(false);
      const id = crypto.randomUUID();
      return new Promise(resolve => {
        const cancel = () => decide(false);
        const timer = setTimeout(cancel, remaining);
        function decide(allow: boolean) {
          if (pending?.id !== id) return;
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          pending = undefined;
          show(undefined);
          resolve(allow && !signal.aborted && Date.now() < request.expiresAt);
        }
        pending = { id, decide };
        signal.addEventListener("abort", cancel, { once: true });
        show({ id, operation: request.operation, expiresAt: request.expiresAt });
      });
    },
    decide(id: string, allow: boolean) {
      if (pending?.id === id) pending.decide(allow);
    },
  };
}
