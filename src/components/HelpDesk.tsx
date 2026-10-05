import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, Link } from "@tanstack/react-router";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { helpDeskPortrait } from "@/assets/help-desk-image";
import { Button } from "@/components/ui/button";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputTextarea, PromptInputFooter, PromptInputSubmit } from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";

const STARTERS = [
  "How do I hire a TEMP?",
  "Where do I connect Kraken?",
  "What does arming a strategy do?",
  "Why is my desk not trading?",
];
const INTERNAL_PATHS = new Set(["/", "/how-it-works", "/risk", "/track-record", "/dashboard", "/live-trading", "/robinhood", "/strategy", "/proposals", "/risk-review", "/floor", "/agency", "/hire", "/collection", "/jobs", "/training", "/employment-record", "/trades", "/performance", "/competition", "/profile", "/start"]);
let tabMessages: UIMessage[] = [];

function HelpDeskChat({ close }: { close: () => void }) {
  const { user } = useAuth();
  const path = useLocation({ select: (location) => location.pathname });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const transport = useMemo(() => new DefaultChatTransport({
    api: "/api/help-desk",
    prepareSendMessagesRequest: async ({ messages }) => {
      const { data } = await supabase.auth.getSession();
      return { body: { messages: messages.slice(-12), path }, headers: data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {} };
    },
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (response.headers.get("X-Help-Desk-Scrubbed") === "true") setNotice("Sensitive information was removed before the Help Desk read your message. Never share keys or recovery phrases.");
      return response;
    },
  }), [path, user?.id]);
  const { messages, sendMessage, status, stop, setMessages } = useChat({
    id: "temp-help-desk", messages: tabMessages, transport,
    onError: (err) => { setError(err.message || "The Help Desk could not answer right now."); inputRef.current?.focus(); },
    onFinish: () => inputRef.current?.focus(),
  });
  useEffect(() => { tabMessages = messages; }, [messages]);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const busy = status === "submitted" || status === "streaming";
  const send = useCallback((text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    if (question.length > 2000) { setError("Keep questions to 2,000 characters or less."); return; }
    setError(""); setNotice("");
    void sendMessage({ text: question });
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [busy, sendMessage]);
  const links = { a: ({ href, children }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
    const target = href?.split(/[?#]/)[0] ?? "";
    if (!INTERNAL_PATHS.has(target) && !/^\/temps\/\d+$/.test(target)) return <span>{children}</span>;
    return <Link to={target} onClick={close} className="underline decoration-2 underline-offset-2">{children}</Link>;
  } };
  return <>
    <Conversation className="min-h-0 flex-1 bg-paper" aria-label="Help Desk messages">
      <ConversationContent className="gap-4 p-4">
        {messages.length === 0 && <div className="space-y-4 py-4">
          <p className="font-mono text-sm text-ink-muted">What can I help you find?</p>
          <div className="flex flex-col items-start gap-2">{STARTERS.map((question) => <Button key={question} type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal rounded-none border-2 text-left font-mono text-xs" onClick={() => send(question)}>{question}</Button>)}</div>
        </div>}
        {messages.map((message) => <Message from={message.role} key={message.id} className="max-w-full">
          <MessageContent className={message.role === "user" ? "rounded-none border-2 border-line bg-ink px-3 py-2 text-background! [&_*]:text-background!" : "rounded-none bg-transparent px-0 py-0 text-ink"}>
            {message.parts.map((part, index) => part.type === "text" ? <MessageResponse key={index} components={links} isAnimating={busy}>{part.text}</MessageResponse> : null)}
          </MessageContent>
        </Message>)}
        {status === "submitted" && <Shimmer className="font-mono text-xs">Thinking...</Shimmer>}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
    <div className="border-t-2 border-line bg-paper p-3">
      {notice && <p role="status" className="mb-2 font-mono text-xs text-tie">{notice}</p>}
      {error && <p role="alert" className="mb-2 font-mono text-xs text-tie">{error}</p>}
      <PromptInput className="rounded-none border-2 border-line bg-paper" onSubmit={(value) => send(value.text)}>
        <PromptInputTextarea ref={inputRef} aria-label="Ask the Help Desk" placeholder="Ask the Help Desk..." maxLength={2000} className="min-h-12 resize-none text-base" />
        <PromptInputFooter className="justify-between">
          <span className="stencil text-ink-muted">{busy ? "Replying" : "Help Desk"}</span>
          <PromptInputSubmit status={status} onStop={stop} className="h-9 w-auto rounded-none bg-lime px-3 font-mono text-xs text-ink">{busy ? "Stop" : "Send"}</PromptInputSubmit>
        </PromptInputFooter>
      </PromptInput>
      <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-muted">The Help Desk explains how TEMP Agency works. It does not give financial advice.</p>
    </div>
  </>;
}

export function HelpDesk() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const close = useCallback(() => { setOpen(false); requestAnimationFrame(() => triggerRef.current?.focus()); }, []);
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key !== "Tab" || !panelRef.current) return;
      const nodes = [...panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], textarea")];
      if (!nodes.length) return;
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);
  // Render the same tree on the server and on the first client pass.
  // Portaling only after mount avoids an SSR hydration mismatch.
  return !mounted ? null : createPortal(<>
    {!open && <div className="group fixed bottom-[calc(16px+env(safe-area-inset-bottom))] right-4 z-[60] flex items-center gap-2 sm:right-6">
      <span className="pointer-events-none border-2 border-line bg-paper px-2 py-1 font-mono text-xs opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">Help Desk</span>
      <Button ref={triggerRef} aria-label="Open the Help Desk" title="Help Desk" className="hard size-[52px] overflow-hidden rounded-full border-2 border-line bg-paper p-0 sm:size-[60px]" onClick={() => setOpen(true)}><img src={helpDeskPortrait} alt="" className="size-full object-cover" /></Button>
    </div>}
    {open && <section ref={panelRef} role="dialog" aria-label="Help Desk" aria-modal="false" className="panel fixed inset-x-0 bottom-0 z-[60] flex h-[min(90dvh,680px)] min-h-0 flex-col overflow-hidden sm:inset-x-auto sm:bottom-[calc(20px+env(safe-area-inset-bottom))] sm:right-6 sm:h-[min(560px,85dvh)] sm:w-[380px]">
      <div className="flex shrink-0 items-center gap-3 border-b-2 border-line bg-sunk p-3">
        <img src={helpDeskPortrait} alt="" className="size-10 rounded-full border-2 border-line object-cover" />
        <div className="min-w-0 flex-1"><h2 className="text-base">Help Desk</h2><span className="stencil text-ink-muted">TEMP Agency</span></div>
        <Button variant="ghost" size="icon" aria-label="Close Help Desk" title="Close" onClick={close} className="rounded-none"><X /></Button>
      </div>
      <HelpDeskChat close={close} />
    </section>}
  </>, document.body);
}
