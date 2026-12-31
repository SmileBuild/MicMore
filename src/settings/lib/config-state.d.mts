export interface ConfigStateOperation {
  patch?: Record<string, unknown>;
  submitted?: Record<string, unknown>;
  sent?: Record<string, unknown>;
  applied?: Record<string, unknown>;
  current: Record<string, unknown>;
  baseline: Record<string, unknown>;
  editableKeys?: readonly string[];
  equals?: (left: unknown, right: unknown) => boolean;
  clone?: (value: unknown) => unknown;
}

export function applySaveResponseState(
  operation: Required<Pick<ConfigStateOperation, 'sent' | 'applied' | 'current' | 'baseline'>>
    & Pick<ConfigStateOperation, 'submitted' | 'equals' | 'clone'>,
): void;

export function applyExternalPatchState(
  operation: Required<Pick<ConfigStateOperation, 'patch' | 'current' | 'baseline' | 'editableKeys'>>
    & Pick<ConfigStateOperation, 'equals' | 'clone'>,
): { conflict: boolean };
