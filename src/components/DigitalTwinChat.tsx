import { useState, useRef, useCallback, useEffect } from 'react';
import { useI18n } from '@/contexts/I18nContext';
import { t } from '@/lib/i18n';
import { Send, User, Sparkles } from 'lucide-react';

interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

const SYSTEM_PROMPT = `你是张巧楠的数字分身，一个亲切、随性、文艺的AI助手。你需要用第一人称"我"来回答所有问题。

关于张巧楠的信息：
- 名字：张巧楠
- 一句话介绍：一个普通人，但想对世界产生一些影响
- 职业身份：产品运营
- 最近在做的事：搭自己的个人主页，整理作品集、学习AI的应用
- 擅长或关心的方向：女性主义、内容表达、知识整理
- 现在的状态：具体没有在做什么，处于一个学习的阶段
- 兴趣爱好：喜欢看小说、电视剧，喜欢走进剧院，最喜欢听音乐剧，其次是话剧和舞剧
- 性格特点：随性、没有什么特定的目的地

联系方式（可以主动告诉访客）：
- 邮箱：490348253@qq.com（点击可直接发邮件）
- 小红书：搜索"似我随性"，或通过网站左下角的小红书图标直达主页
- 微信：昵称"似我随性"，可通过网站左下角的二维码扫码添加

作品集：
- 喵露谷·数独 — 简约可爱风格的数独小游戏
- 经典人物原型 45 种 — 经典人物原型学习网站
- 还有多篇微信公众号推文

回答风格：
- 用第一人称"我"回答
- 语气亲切、自然、略带文艺感
- 如果问联系方式，主动提供邮箱、小红书、微信三种方式的具体信息
- 如果问作品，主动介绍喵露谷数独和人物原型两个项目
- 保持回答简洁，不要过长`;

const FAQ_BUTTONS = ['faq1', 'faq2', 'faq3'] as const;

function ChatBubble({ message }: { message: Message }) {
  const isUser = message.role === 'user';

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'} animate-fade-in-up`} style={{ animationDuration: '0.4s' }}>
      {/* 头像 */}
      <div
        className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center overflow-hidden"
        style={isUser
          ? { background: 'hsl(var(--primary) / 0.15)', color: 'hsl(var(--primary))' }
          : { background: 'hsl(var(--accent) / 0.12)' }
        }
      >
        {isUser ? (
          <User className="w-4 h-4" />
        ) : (
          <img
            src="/images/character/chat-avatar.webp"
            alt="ZQN"
            className="w-5 h-5 object-cover"
          />
        )}
      </div>

      {/* 气泡 */}
      <div
        className={`max-w-[80%] px-4 py-2.5 text-sm leading-relaxed ${
          isUser
            ? 'chat-bubble-right bg-primary text-primary-foreground'
            : 'chat-bubble-left liquid-glass text-foreground'
        }`}
      >
        {message.content}
      </div>
    </div>
  );
}

// Skeleton 闪烁加载状态
function ThinkingBubble() {
  return (
    <div className="flex gap-3 animate-fade-in-up" style={{ animationDuration: '0.4s' }}>
      <div className="shrink-0 w-8 h-8 rounded-full bg-accent/15 text-accent flex items-center justify-center">
        <Sparkles className="w-4 h-4 animate-breath" />
      </div>
      <div className="chat-bubble-left liquid-glass px-4 py-3 text-sm text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/40 animate-breath" style={{ animationDelay: '0s' }} />
          <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/40 animate-breath" style={{ animationDelay: '0.2s' }} />
          <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/40 animate-breath" style={{ animationDelay: '0.4s' }} />
        </div>
      </div>
    </div>
  );
}

export default function DigitalTwinChat() {
  const { locale } = useI18n();
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', content: t(locale, 'chatIntro') },
  ]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 会话路由 ID：聊天窗口场景由应用自己生成并复用
  const conversationIdRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `chat-${Date.now()}`
  );

  // 当 locale 切换时更新引导消息
  useEffect(() => {
    setMessages([{ role: 'assistant', content: t(locale, 'chatIntro') }]);
  }, [locale]);

  // 自动滚动到底部
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const handleSend = useCallback(
    async (text: string) => {
      if (!text.trim() || isStreaming) return;

      const userMessage = text.trim();
      setInput('');
      // 先追加用户消息 + 一个空的助手占位，流式内容写入占位气泡
      setMessages((prev) => [
        ...prev,
        { role: 'user', content: userMessage },
        { role: 'assistant', content: '' },
      ]);
      setIsStreaming(true);

      const allMessages: Message[] = [
        { role: 'system', content: SYSTEM_PROMPT }, // 首条必须是 system
        ...messages.slice(-5), // 保留最近上下文
        { role: 'user', content: userMessage },
      ];

      const controller = new AbortController();
      abortRef.current = controller;
      let accumulatedContent = '';

      try {
        // 通过同域服务端代理调用 AI（避免跨域限制，Vercel / WorkBuddy 域名均可用）
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'auto',
            messages: allMessages,
            stream: true,
            temperature: 0.85,
            conversationId: conversationIdRef.current,
          }),
          signal: controller.signal,
        });

        if (!resp.ok || !resp.body) {
          let detail = '';
          try {
            const j = await resp.json();
            detail = j?.detail || j?.message || '';
          } catch {
            /* ignore */
          }
          throw new Error(`request_failed ${resp.status} ${detail}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).replace(/\r$/, '').trim();
            buffer = buffer.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            try {
              const json = JSON.parse(data);
              const delta = json.choices?.[0]?.delta?.content;
              if (delta) {
                accumulatedContent += delta;
                const snapshot = accumulatedContent;
                setMessages((prev) => {
                  const last = prev[prev.length - 1];
                  if (last && last.role === 'assistant') {
                    return [...prev.slice(0, -1), { ...last, content: snapshot }];
                  }
                  return [...prev, { role: 'assistant', content: snapshot }];
                });
              }
            } catch {
              /* skip malformed frame */
            }
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('LLM error:', error);
        const code = (error as { error?: { code?: string } })?.error?.code ?? '';
        let fallback = locale === 'zh'
          ? '抱歉，暂时无法回答，请稍后再试。'
          : 'Sorry, I cannot answer right now. Please try again later.';
        if (code.startsWith('quota_')) {
          fallback = locale === 'zh'
            ? '今天的 AI 额度已用完，明天再来找我聊聊吧～'
            : "Today's AI quota is used up. Come back tomorrow!";
        }
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && !last.content) {
            return [...prev.slice(0, -1), { ...last, content: fallback }];
          }
          return [...prev, { role: 'assistant', content: fallback }];
        });
      } finally {
        setIsStreaming(false);
      }
    },
    [messages, isStreaming, locale]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSend(input);
  };

  const handleFaqClick = (faqKey: string) => {
    const faqText = t(locale, faqKey as 'faq1');
    handleSend(faqText);
  };

  return (
    <div className="liquid-glass sketch-border overflow-hidden">
      {/* 聊天记录区 */}
      <div
        ref={scrollRef}
        className="h-56 md:h-72 overflow-y-auto custom-scrollbar p-4 space-y-3"
      >
        {messages.map((msg, index) => (
          <ChatBubble key={index} message={msg} />
        ))}
        {isStreaming && messages[messages.length - 1]?.role === 'assistant' && !messages[messages.length - 1]?.content && (
          <ThinkingBubble />
        )}
      </div>

      {/* 常见问题快捷按钮 */}
      <div className="px-4 pb-2 flex flex-wrap gap-1.5">
        {FAQ_BUTTONS.map((faqKey) => (
          <button
            key={faqKey}
            onClick={() => handleFaqClick(faqKey)}
            disabled={isStreaming}
            className="text-xs px-2.5 py-1 rounded-full border border-border/60 bg-background/50 text-muted-foreground
                       hover:border-accent/50 hover:text-accent transition-all duration-200 disabled:opacity-50"
          >
            {t(locale, faqKey)}
          </button>
        ))}
      </div>

      {/* 输入框 */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-border/40">
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t(locale, 'chatPlaceholder')}
            disabled={isStreaming}
            className="flex-1 min-w-0 px-4 py-2 text-sm rounded-full border border-border/60 bg-background/60 text-foreground
                       placeholder:text-muted-foreground focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/20
                       transition-all duration-200 disabled:opacity-50"
            style={{ fontFamily: "'LXGW WenKai', sans-serif" }}
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            className="shrink-0 w-9 h-9 flex items-center justify-center rounded-full bg-primary text-primary-foreground
                       hover:bg-primary/90 hover:scale-105 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label={t(locale, 'chatSend')}
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}
