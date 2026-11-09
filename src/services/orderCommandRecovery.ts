import { registerSessionCache } from './sessionCache';

// An unknown network outcome must reuse the same command on an explicit retry.
// Values are session-only and cleared on logout/account credential reset.
const commands = new Map<string, {id: string; pending?: Promise<unknown>}>();
registerSessionCache(() => commands.clear());
export async function recoverableOrderCommand<T>(token: string, payload: Record<string, unknown>, send: (commandId: string) => Promise<T>): Promise<T> {
  const fingerprint = JSON.stringify([token, payload]);
  let command = commands.get(fingerprint);
  if (command?.pending) return command.pending as Promise<T>;
  if (!command) {
    command = {id: crypto.randomUUID()};
    commands.set(fingerprint, command);
  }
  const current = command;
  const request = send(current.id).then((result) => {
    if (commands.get(fingerprint) === current) commands.delete(fingerprint);
    return result;
  }).finally(() => {if(commands.get(fingerprint) === current) delete current.pending;});
  current.pending = request;
  return request;
}
