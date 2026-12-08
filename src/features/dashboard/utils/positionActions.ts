import type { PositionItem } from '../types';

type PositionActionKind = 'close' | 'reverse';

export type PositionAction =
  | { kind: PositionActionKind; status: 'loading'; requestId: string }
  | { kind: PositionActionKind; status: 'failed'; error: string };

export type PositionActions = Partial<Record<string, PositionAction>>;

export const positionActionKey = ({ id, accountId }: Pick<PositionItem, 'id' | 'accountId'>): string =>
  JSON.stringify([accountId ?? null, id]);
