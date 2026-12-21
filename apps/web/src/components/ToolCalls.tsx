import { useTranslation } from 'react-i18next';
import type { ToolCall } from '../api/types.ts';

const MAX_ARGS_LENGTH = 300;

/** `name({"q":"x"})`, truncated. Arguments may come from an LLM: rendered as plain text. */
export function formatToolCall(call: ToolCall): string {
  let args = '';
  try {
    args = Object.keys(call.args).length ? JSON.stringify(call.args) : '';
  } catch {
    args = '…';
  }
  if (args.length > MAX_ARGS_LENGTH) args = `${args.slice(0, MAX_ARGS_LENGTH)}…`;
  return `${call.name}(${args})`;
}

export function ToolCallLine({ call }: { call: ToolCall }) {
  const { t } = useTranslation();
  return <>{t('scout.toolUsed', { call: formatToolCall(call) })}</>;
}

export function ToolCallList({ calls }: { calls: ToolCall[] }) {
  if (calls.length === 0) return null;
  return (
    <ul className="tool-calls">
      {calls.map((c, i) => (
        <li key={i}>
          <ToolCallLine call={c} />
        </li>
      ))}
    </ul>
  );
}
