export interface OwnedFlow {
  cancelled: boolean;
}

export interface FlowOwnership<T extends OwnedFlow> {
  current: () => T | null;
  replace: (next: T) => T | null;
  owns: (candidate: T | null) => boolean;
  clear: (candidate: T) => boolean;
}

export interface PreviewIdentity {
  sessionId: string;
  previewId: string;
}

export function createFlowOwnership<T extends OwnedFlow>(): FlowOwnership<T>;
export function samePreviewIdentity(
  current: PreviewIdentity | null | undefined,
  candidate: PreviewIdentity | null | undefined,
): boolean;
