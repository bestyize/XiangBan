import { attachmentCards } from './attachments.ts';
import { legacyCommunityMessage } from './community-context.ts';
import { generatedImages } from './generated-images.ts';
import { modelFailure, retryNotice, toolInputNotice } from './model-errors.ts';
import { withoutVoiceNotes } from '../../voice/interruption.ts';
import type { ChatItem, KernelEvent, SessionView, WireMessage } from './types.ts';

export function newView(id: string, loaded = false): SessionView {
  return { id, items: [], loaded, running: false, approvals: [], questions: [], status: '', seq: 0 };
}

export const nextId = (view: SessionView) => `${view.id}:${++view.seq}`;

const textOf = (message: WireMessage) => (message.parts ?? []).map(part => (part.type === 'text' ? part.text : '')).join('');
const toolOutput = (output: string, structured: unknown) => structured === undefined || structured === null ? output : [output, JSON.stringify(structured, null, 2)].filter(Boolean).join('\n');

/** What the conversation shows where an older part was replaced by a summary. */
export function summaryNotice(view: SessionView, summary: string): ChatItem {
  return { kind: 'notice', id: nextId(view), tone: 'info', text: '较早的对话已压缩成摘要，小伴之后会参考摘要和最近的内容。', details: summary, detailsLabel: '查看摘要' };
}

/** Shown after an answer that changed files with the file tools; its button puts them back. */
/** Starts the note the host adds to a conversation when its folder changes (`chat/workspace.rs`). */
export const WORKSPACE_SWITCH_MARK = '【工作区已切换】';

export function workspaceNotice(view: SessionView, path: string): ChatItem {
  return { kind: 'notice', id: nextId(view), tone: 'info', text: `工作区已切换到 ${path}，之后的操作都在这个文件夹里进行。` };
}

/** The last answer stopped because the app quit or crashed while it ran: say what may already have happened. */
export function interruptedNotice(view: SessionView, tools: string[], label: (name: string) => string): ChatItem {
  const names = [...new Set(tools.map(label))];
  const text = names.length
    ? `上次回答在中途中断了（小伴被关闭或意外退出）。这些操作可能已经执行：${names.join('、')}。请先检查结果，再决定是否继续。`
    : '上次回答在中途中断了（小伴被关闭或意外退出），没有完成。可以点“继续”接着做。';
  return { kind: 'notice', id: nextId(view), tone: 'warning', text, canContinue: true };
}

export function checkpointNotice(view: SessionView, runId: string, files: string[]): ChatItem {
  return { kind: 'notice', id: nextId(view), tone: 'info', text: `这轮回答修改了 ${files.length} 个文件，可以撤销。`, details: files.join('\n'), detailsLabel: '查看文件', undoRun: runId };
}

/** The conversation as it was saved: tool results are put onto the calls they answer. */
export function itemsFromHistory(view: SessionView, messages: WireMessage[]): ChatItem[] {
  const items: ChatItem[] = [];
  const tools = new Map<string, Extract<ChatItem, { kind: 'tool' }>>();
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user' && message.synthetic && message.context_summary) {
      items.push(summaryNotice(view, message.context_summary.text));
      continue;
    }
    if (message.synthetic) {
      const text = textOf(message);
      if (text.startsWith(WORKSPACE_SWITCH_MARK)) items.push(workspaceNotice(view, /在“(.+?)”里工作/.exec(text)?.[1] ?? '新文件夹'));
      continue;
    }
    if (message.role === 'user') {
      const images = (message.parts ?? []).filter(part => part.type === 'image').map(part => (part as { url: string }).url);
      const metadata = message.structured_content;
      // Native goal dispatch expands the model input while retaining what the
      // user actually sent for history and live message projection.
      const original = metadata && typeof metadata === 'object' && 'goalResumeText' in metadata && typeof metadata.goalResumeText === 'string' ? metadata.goalResumeText : textOf(message);
      const text = withoutVoiceNotes(legacyCommunityMessage(original).text);
      const files = attachmentCards(message.structured_content);
      const outboxId = metadata && typeof metadata === 'object' && 'outboxId' in metadata && typeof metadata.outboxId === 'string' ? metadata.outboxId : undefined;
      if (text || images.length || files.length) items.push({ kind: 'user', id: nextId(view), text, images, ...(outboxId ? { outboxId } : {}), ...(message.structured_content && typeof message.structured_content === 'object' && 'delivery' in message.structured_content && message.structured_content.delivery === 'steer' ? { delivery: 'steer' as const } : {}), ...(files.length ? { files } : {}) });
    } else if (message.role === 'assistant') {
      for (const segment of message.reasoning ?? []) {
        if (segment.text.trim()) items.push({
          kind: 'reasoning', id: nextId(view), text: segment.text,
          reasoningKind: segment.kind, streaming: false,
        });
      }
      const text = textOf(message);
      if (text.trim()) items.push({ kind: 'assistant', id: nextId(view), text, streaming: false });
      for (const call of message.tool_calls ?? []) {
        const item = { kind: 'tool' as const, id: call.id, name: call.name, arguments: call.arguments, output: '', status: 'running' as const };
        tools.set(call.id, item);
        items.push(item);
      }
      const metadata = message.structured_content;
      const next = messages[index + 1];
      const recovery = next?.synthetic ? next.structured_content : null;
      const recovered = metadata && typeof metadata === 'object' && 'recovery_run_id' in metadata
        && recovery && typeof recovery === 'object' && 'stream_recovery_run_id' in recovery
        && metadata.recovery_run_id === recovery.stream_recovery_run_id;
      if (metadata && typeof metadata === 'object' && 'interrupted' in metadata && metadata.interrupted === true
        && !recovered) {
        items.push({ kind: 'notice', id: nextId(view), tone: 'warning',
          text: '这段回答在中途中断，已保留生成的内容。', canContinue: true });
      }
    } else if (message.role === 'tool' && message.tool_call_id) {
      const item = tools.get(message.tool_call_id);
      if (item) {
        item.output = toolOutput(textOf(message), message.structured_content); item.status = message.is_error ? 'error' : 'done';
        if (item.name === 'image_generate' && !message.is_error) item.generatedImages = generatedImages(message.structured_content);
      }
    }
  }
  // A call that never got an answer was cut short, for example by closing the app.
  for (const item of tools.values()) if (item.status === 'running') { item.status = 'error'; item.output = item.output || '没有执行完就中断了'; }
  return items;
}

/** The kernel's `MaxTurns` error (`error.rs`). */
const TURN_LIMIT = /stopped after reaching the turn limit/;

function endStreaming(view: SessionView) {
  for (const item of view.items) if ((item.kind === 'assistant' || item.kind === 'reasoning') && item.streaming) item.streaming = false;
}

/** Compatibility with hosts that reported a cutoff before attempting automatic recovery. */
function clearRecoveredCutoff(view: SessionView) {
  const start = view.items.map(item => item.kind).lastIndexOf('user');
  view.items = view.items.filter((item, at) => at <= start || item.kind !== 'notice' || item.code !== 'truncated');
}

function settle(view: SessionView) {
  endStreaming(view);
  if (view.usage) {
    const lastUser = view.items.map(i => i.kind).lastIndexOf('user');
    const reply = view.items.slice(lastUser + 1).reverse().find(i => i.kind === 'assistant');
    if (reply?.kind === 'assistant') reply.usage = view.usage;
    view.usage = undefined;
  }
  for (const item of view.items) if (item.kind === 'tool' && item.status === 'running') { item.status = 'error'; item.output = item.output || '已中断'; delete item.waitingFor; }
  view.running = false;
  view.approvals = [];
  view.questions = [];
  view.status = '';
}

/** Folds one event of a running answer into the conversation shown. */
export function applyEvent(view: SessionView, event: KernelEvent): void {
  view.activityAt = Date.now();
  if (event.type !== 'retrying' && event.type !== 'usage') view.retry = undefined;
  switch (event.type) {
    case 'user_message': {
      endStreaming(view);
      view.items.push(...itemsFromHistory(view, [event.message]));
      view.running = true;
      view.status = '';
      break;
    }
    case 'reasoning_delta': {
      if (!event.text) break;
      view.status = '';
      const last = view.items[view.items.length - 1];
      if (last?.kind === 'reasoning' && last.streaming && last.reasoningKind === event.kind) {
        last.text += event.text;
      } else {
        endStreaming(view);
        view.items.push({
          kind: 'reasoning', id: nextId(view), reasoningKind: event.kind,
          text: event.text, streaming: true,
        });
      }
      break;
    }
    case 'text_delta': {
      view.status = '';
      const current = view.items[view.items.length - 1];
      if (current?.kind === 'reasoning') endStreaming(view);
      const last = view.items[view.items.length - 1];
      if (last?.kind === 'assistant' && last.streaming) last.text += event.text;
      else view.items.push({ kind: 'assistant', id: nextId(view), text: event.text, streaming: true });
      break;
    }
    case 'tool_start':
      view.status = '';
      endStreaming(view);
      view.items.push({ kind: 'tool', id: event.id, name: event.name, arguments: event.arguments, output: '', status: 'running' });
      break;
    case 'tool_input':
      view.status = toolInputNotice(event.name, event.path, event.bytes);
      break;
    case 'tool_dispatched':
      // The existing tool card remains running; dispatch is an execution-log boundary.
      break;
    case 'tool_waiting': {
      const item = view.items.find((i): i is Extract<ChatItem, { kind: 'tool' }> => i.kind === 'tool' && i.id === event.id);
      if (!item || item.status !== 'running') break;
      if (event.waiting) item.waitingFor = { resource: event.resource, ownerSession: event.owner_session ?? undefined };
      else delete item.waitingFor;
      view.status = view.items.some(i => i.kind === 'tool' && i.waitingFor)
        ? '另一个会话正在使用所需资源，释放后会自动继续。可以随时停止。' : '';
      break;
    }
    case 'tool_end': {
      const item = view.items.find((i): i is Extract<ChatItem, { kind: 'tool' }> => i.kind === 'tool' && i.id === event.id);
      const output = toolOutput(event.output, event.structured_content);
      if (item) {
        if (item.waitingFor) view.status = '';
        delete item.waitingFor;
        item.output = output; item.status = event.is_error ? 'error' : 'done';
        if (item.name === 'image_generate' && !event.is_error) item.generatedImages = generatedImages(event.structured_content);
      }
      else view.items.push({ kind: 'tool', id: event.id, name: '', arguments: '', output, status: event.is_error ? 'error' : 'done' });
      if (!event.is_error) clearRecoveredCutoff(view);
      break;
    }
    case 'retrying':
      // 重试会重新生成：失败那一次已经流出的思考内容作废，不留在界面上和新的思考重复。
      while (view.items[view.items.length - 1]?.kind === 'reasoning' && (view.items[view.items.length - 1] as { streaming?: boolean }).streaming) view.items.pop();
      view.status = retryNotice(event.attempt, event.message);
      view.retry = event.attempt;
      break;
    case 'truncated':
      endStreaming(view);
      view.items.push({ kind: 'notice', id: nextId(view), tone: 'warning', code: 'truncated', text: '回答达到单次输出上限，尚未完成。', canContinue: true });
      break;
    case 'continuing':
      // The next reply is a new message, not more of the one that just stopped.
      endStreaming(view);
      clearRecoveredCutoff(view);
      view.status = event.reason === 'tool_call_length'
        ? '代码生成超过单次输出上限，小伴正在调整步骤重试…'
        : event.reason === 'process_pending' ? '正在等待本轮进程并检查退出结果…'
        : event.reason === 'delivery_unverified' ? '正在检查交付文件…'
        : event.reason === 'already_authorized' ? '正在继续已确认的步骤…'
        : event.reason === 'no_progress_warning' ? '连续几轮没有新进展，已提醒小伴停下来说明情况…'
        : event.reason === 'provider_interrupted' ? '模型连接中断，已保存进展，小伴正在接着处理…'
        : event.reason === 'length' ? '回答达到单次输出上限，小伴正在接着写…'
          : '还没做完，小伴继续处理中…';
      break;
    case 'done':
      settle(view);
      break;
    case 'cancelled':
      settle(view);
      view.items.push({ kind: 'notice', id: nextId(view), tone: 'info', text: '已停止' });
      break;
    case 'error': {
      const lastUser = view.items.map(i => i.kind).lastIndexOf('user');
      const partial = view.items.slice(lastUser + 1).some(i => i.kind === 'tool' || i.kind === 'assistant' || i.kind === 'reasoning');
      settle(view);
      if (/^run budget exceeded:/.test(event.message)) {
        view.items.push({ kind: 'notice', id: nextId(view), tone: 'warning', text: event.message.endsWith('elapsed time') ? '本轮运行时间已达到上限，已暂停。已完成的进展已保存。' : event.message.endsWith('reported tokens') ? '本轮累计模型用量已达到上限，已暂停。请评估剩余工作后继续。' : '本轮操作次数已达到上限，已暂停。点“继续”可以从已保存的进展接着处理。', canContinue: true, details: event.message });
        break;
      }
      if (/^run paused by continuation guard:/.test(event.message)) {
        const uncertain = event.message.endsWith(': tool_outcome_needs_review');
        const invalid = event.message.endsWith(': invalid_model_terminal_or_call_identity');
        const text = uncertain ? '操作结果尚未确认，已暂停。请先核对实际状态，勿直接重复执行；后续修改会重新请求授权。'
          : invalid ? '模型返回了不完整或无效的终态，本批操作未执行。请调整请求或模型后再继续。'
          : event.message.endsWith(': resources_busy') ? '另一个会话正在修改同一文件、独占电脑控制，或有操作结果尚未确认，当前任务已暂停。请查看执行详情；同项目并行修改可使用“在独立副本中工作”。'
          : event.message.endsWith(': no_progress_tool_rounds') ? stallNotice(view.items.slice(lastUser + 1))
          : event.message.endsWith(': delivery_unverified') ? '本轮交付文件缺失或尚未更新，已保存进展。请核对工作区后继续。'
          : event.message.endsWith(': verification_required') ? '目标尚未通过指定命令验收，已保存进展并暂停。可处理验收问题后继续。'
          : event.message.endsWith(': unfinished_milestones') ? '还有未完成的里程碑，已保存计划和交接说明。可调整任务后继续。'
          : event.message.endsWith(': progress_store_unavailable') ? '任务进度暂时无法读取，已暂停。请检查本机存储后继续。'
          : event.message.endsWith(': permission_denied') ? '你已拒绝本次操作，任务已暂停。小伴不会自动重试或换工具绕过。'
          : event.message.endsWith(': output_length_limit')
          ? '连续多次生成的工具参数超过输出上限，小伴已暂停。已完成的操作已保留，点“继续”可以接着处理。'
          : event.message.endsWith(': no_progress')
          ? '连续多次未取得新进展，小伴已暂停。点“继续”可以接着尝试。'
          : '已达到自动续跑次数上限，小伴已暂停。点“继续”可以接着做。';
        view.items.push({ kind: 'notice', id: nextId(view), tone: 'warning', text, canContinue: !uncertain && !invalid, ...(invalid ? {canSwitchModel:true}:{}), details: event.message });
        break;
      }
      if (TURN_LIMIT.test(event.message)) {
        // Not a model failure: the work so far is saved and can simply go on.
        view.items.push({ kind: 'notice', id: nextId(view), tone: 'warning', text: '这一轮步骤太多，先停在这里。点“继续”让小伴接着做。',
          canContinue: true, details: event.message });
        break;
      }
      if (/request[_ -]too[_ -]large|\b413\b/i.test(event.message)) {
        view.items.push({ kind: 'notice', id: nextId(view), tone: 'error', text: modelFailure(event.message).message, details: event.message });
        break;
      }
      view.items.push({ kind: 'notice', id: nextId(view), tone: 'error', text: modelFailure(event.message).message,
        canSwitchModel: true, canRetry: lastUser >= 0 && !partial, canContinue: lastUser >= 0 && partial, details: event.message });
      break;
    }
    case 'usage':
      // One per model call: the answer's total is their sum, research helpers' calls included.
      view.usage = { prompt: (view.usage?.prompt ?? 0) + event.prompt_tokens, completion: (view.usage?.completion ?? 0) + event.completion_tokens };
      break;
  }
}

const STALL_LABELS: Record<string, string> = { list_dir: '查看目录', read_file: '读取文件', grep: '搜索', shell: '执行命令' };

/** Why a run stopped for going round in circles: names what it kept doing, from the calls of this answer. */
export function stallNotice(items: ChatItem[]): string {
  const counts = new Map<string, { name: string; target: string; count: number }>();
  for (const item of items) {
    if (item.kind !== 'tool' || !item.name) continue;
    const target = describeCall(item.name, item.arguments);
    const key = `${item.name}\u0000${target}`;
    const seen = counts.get(key) ?? { name: item.name, target, count: 0 };
    seen.count += 1;
    counts.set(key, seen);
  }
  const top = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  const tail = '已完成的进展已保存。点“继续”让小伴换个思路接着做，或告诉它该怎么办。';
  if (!top || top.count < 3) return `模型连续多轮没有取得新进展，已暂停。${tail}`;
  const what = `${STALL_LABELS[top.name] ?? `调用「${top.name}」`}${top.target ? `“${top.target}”` : ''}`;
  return `模型连续多轮没有新进展，一直在重复${what}（共 ${top.count} 次），已暂停。${tail}`;
}

/** A short label for a tool call's arguments, shown on the collapsed card. */
export function describeCall(name: string, argumentsJson: string): string {
  let args: Record<string, unknown> = {};
  try { const parsed = JSON.parse(argumentsJson); if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>; } catch { /* half-written arguments */ }
  const pick = (...keys: string[]) => keys.map(key => args[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '');
  const pack = args.pack && typeof args.pack === 'object' ? args.pack as Record<string, unknown> : {};
  const packName = typeof pack.name === 'string' ? pack.name : typeof pack.id === 'string' ? pack.id : '';
  const text = name === 'shell' ? pick('command')
    : name === 'effect_create' ? packName
    : name === 'community_share' ? pick('id')
    : name === 'community_open' ? pick('target')
    : pick('command', 'path', 'url', 'query', 'pattern', 'kind', 'title', 'name', 'id', 'text', 'question', 'expression', 'skin', 'theme', 'gameId');
  const line = (text ?? '').split('\n')[0].trim();
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}
