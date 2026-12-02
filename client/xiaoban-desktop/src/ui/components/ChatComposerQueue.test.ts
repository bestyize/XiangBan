// @vitest-environment happy-dom
import {flushPromises,mount} from '@vue/test-utils';
import {reactive} from 'vue';
import {describe,it,expect,vi} from 'vitest';
import ChatComposer from './ChatComposer.vue';
import {createChatStore} from '../chat/chat-store.ts';
import {newView} from '../chat/view.ts';
import ChatMessageQueue from './ChatMessageQueue.vue';
const native = vi.hoisted(() => vi.fn(async(command:string):Promise<unknown> => command === 'chat_screenshot' ? 'data:image/png;base64,YQ==' : command === 'get_ai_config' ? {model:'test',providers:[]} : []));
vi.mock('../../bridge.ts',async original=>({...await original<any>(),invoke:native}));
function setup() {
  const host=vi.fn(async(command:string) => command==='chat_enqueue' ? {revision:1,paused:false,reason:'',enqueuedId:'q1',items:[{id:'q1',text:'next',images:1,files:[],mode:'queue',dispatching:false}]} : undefined);
  const chat=createChatStore({desktop:true,invoke:host as any,listen:vi.fn().mockResolvedValue(()=>{}),notify:vi.fn()});
  chat.currentId='s1';chat.sessions=[{id:'s1',title:'chat',createdAt:1,updatedAt:1}];chat.views.s1=newView('s1',true);chat.views.s1.running=true;chat.configured=true;
  const store=reactive({desktop:true,page:'chat',chat,creationDraft:null,notify:vi.fn(),navigate:vi.fn()});
  const wrapper=mount(ChatComposer,{props:{store:store as any,page:'chat',pet:false},global:{stubs:{ChatWorkbenchTools:{props:['fileDisabled','screenshotDisabled'],emits:['screenshot'],template:'<button data-testid="shot" :disabled="screenshotDisabled" @click="$emit(\'screenshot\')">shot</button>'},ChatComposerModel:true,ChatWorkspaceMenu:true,ChatPermissionMenu:true,ChatContextRing:true,ChatExpertChip:true}}});
  return{host,chat,wrapper};
}
describe('composing while a reply is running',()=>{
  it('counts only messages still waiting and shows an in-flight message once',async()=>{
    const h=setup();
    const sending={id:'q1',text:'正在投递的正文',images:0,files:[],mode:'queue' as const,dispatching:true};
    h.chat.queues.s1={revision:1,paused:false,reason:'',items:[sending]};
    const queue=mount(ChatMessageQueue,{props:{chat:h.chat,running:true}});
    expect(queue.get('[role=status]').text()).toContain('正在发送');
    expect(queue.text()).not.toContain(sending.text);expect(queue.find('.queue-summary').exists()).toBe(false);
    h.chat.queues.s1.items.push({...sending,id:'q2',text:'下一条反馈',dispatching:false});await flushPromises();
    expect(queue.get('.queue-summary').text()).toContain('1 条');
    expect(queue.findAll('li')).toHaveLength(1);expect(queue.get('li').text()).toContain('下一条反馈');
    queue.unmount();h.wrapper.unmount();h.chat.dispose();
  });
  it('accepts a screenshot and Enter queues it without stopping the active reply',async()=>{
    const h=setup();await flushPromises();expect(h.wrapper.get('[data-testid=shot]').attributes('disabled')).toBeUndefined();
    await h.wrapper.get('[data-testid=shot]').trigger('click');await flushPromises();expect(h.chat.draft.attachments).toHaveLength(1);
    await h.wrapper.get('textarea').setValue('next');expect(h.wrapper.find('[data-testid=chat-stop]').exists()).toBe(true);expect(h.wrapper.get('[data-testid=chat-send]').attributes('aria-label')).toBe('加入队列');
    await h.wrapper.get('textarea').trigger('keydown',{key:'Enter'});await flushPromises();
    expect(h.host.mock.calls.find(([c])=>c==='chat_enqueue')).toBeDefined();expect(h.host.mock.calls.some(([c])=>c==='chat_cancel')).toBe(false);expect(h.chat.draft.text).toBe('');expect(h.chat.draft.attachments).toHaveLength(0);expect(h.chat.queue?.items).toHaveLength(1);
    h.wrapper.unmount();h.chat.dispose();
  });
  it('can explicitly queue an independent task when earlier deliveries are held', async () => {
    const h = setup();
    h.chat.views.s1.running = false;
    h.chat.queues.s1 = { revision: 2, paused: true, reason: '上一项尚未交付', items: [
      { id: 'held', text: '发布报告', images: 0, files: [], mode: 'queue', held: true, dispatching: false },
    ] };
    await h.wrapper.get('textarea').setValue('查询天气');
    await h.wrapper.get('[data-testid=chat-delivery-menu]').trigger('click');
    const menu = h.wrapper.get('[role=menu]');
    expect(menu.text()).not.toContain('停止并发送');
    await menu.findAll('[role=menuitem]').find(item => item.text().includes('独立排队'))!.trigger('click');
    await flushPromises();
    expect(h.host).toHaveBeenCalledWith('chat_enqueue', expect.objectContaining({ text: '查询天气', mode: 'independent', stopNow: false }));
    h.wrapper.unmount();
    h.chat.dispose();
  });
  it('keeps a draft intact when Stop is pressed and never queues that draft',async()=>{
    const h=setup();await flushPromises();h.chat.draft.text='not yet submitted';h.chat.draft.attachments=['data:image/png;base64,YQ=='];await flushPromises();
    await h.wrapper.get('[data-testid=chat-stop]').trigger('click');await flushPromises();
    expect(h.host.mock.calls.some(([c])=>c==='chat_cancel')).toBe(true);expect(h.host.mock.calls.some(([c])=>c==='chat_enqueue')).toBe(false);expect(h.chat.draft.text).toBe('not yet submitted');expect(h.chat.draft.attachments).toHaveLength(1);h.wrapper.unmount();h.chat.dispose();
  });
  it('lets the user remove a pending attachment while the model is replying',async()=>{
    const h=setup();h.chat.draft.attachments=['data:image/png;base64,YQ=='];await flushPromises();
    await h.wrapper.get('[data-testid=chat-attachment-remove-0]').trigger('click');expect(h.chat.draft.attachments).toHaveLength(0);h.wrapper.unmount();h.chat.dispose();
  });
});

describe('follow-up predictions', () => {
  it('accepts the suggestion as a draft without sending it', async () => {
    const h = setup();
    native.mockResolvedValueOnce('按刚才定的方案实现。');
    h.chat.views.s1.running = false;
    h.chat.completedReply = { session: 's1' };
    await flushPromises();
    const input = h.wrapper.get('textarea');
    expect(input.attributes('placeholder')).toContain('按刚才定的方案实现。');
    expect(h.chat.draft.text).toBe('');
    await input.trigger('keydown', { key: 'Tab' });
    expect(h.chat.draft.text).toBe('按刚才定的方案实现。');
    expect(h.host.mock.calls.some(([command]) => command === 'chat_send')).toBe(false);
    h.wrapper.unmount();
    h.chat.dispose();
  });

  it('discards a late suggestion after the user starts typing', async () => {
    const h = setup();
    let resolve!: (text: string) => void;
    native.mockReturnValueOnce(new Promise<string>(done => { resolve = done; }));
    h.chat.views.s1.running = false;
    h.chat.completedReply = { session: 's1' };
    await flushPromises();
    const input = h.wrapper.get('textarea');
    await input.setValue('我想先看看其他方案');
    await input.setValue('');
    resolve('按刚才定的方案实现。');
    await flushPromises();
    expect(input.attributes('placeholder')).not.toContain('按刚才定的方案实现。');
    h.wrapper.unmount();
    h.chat.dispose();
  });
});
