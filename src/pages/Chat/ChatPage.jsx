import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { ArrowLeft, MessageCircle, Plus, Send, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import './ChatPage.css';

const mergeMessages = (current, incoming) => {
  const messages = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => messages.set(message.id, message));
  return Array.from(messages.values()).sort((left, right) => left.id - right.id);
};

const getSocketError = (error) =>
  error?.message || 'No se pudo completar la operación del chat.';

const emitWithAck = (socket, event, payload) => new Promise((resolve, reject) => {
  socket.timeout(7000).emit(event, payload, (timeoutError, result) => {
    if (timeoutError) {
      reject(new Error('El chat tardó demasiado en responder. Inténtalo de nuevo.'));
      return;
    }
    if (!result?.ok) {
      reject(new Error(result?.error || 'No se pudo completar la operación del chat.'));
      return;
    }
    resolve(result.data);
  });
});

const formatMessageTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
};

export default function ChatPage() {
  const { token, user } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [content, setContent] = useState('');
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState('');
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [openingConversation, setOpeningConversation] = useState(false);
  const [sending, setSending] = useState(false);
  const [showNewConversation, setShowNewConversation] = useState(false);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const skipAutoScrollRef = useRef(false);
  const selectedConversationIdRef = useRef(null);
  const conversationsRef = useRef([]);
  const socketRef = useRef(null);
  const email = String(user?.email || '').trim().toLowerCase();

  const selectConversation = async (conversation, socket = socketRef.current) => {
    selectedConversationIdRef.current = conversation.id;
    setSelectedConversation(conversation);
    setMessages([]);
    setHistoryHasMore(false);
    setError('');
    if (!socket?.connected) return;

    setLoadingHistory(true);
    try {
      const history = await emitWithAck(socket, 'chat:history', {
        conversationId: conversation.id,
      });
      if (selectedConversationIdRef.current === conversation.id) {
        setMessages((current) => mergeMessages(current, history.messages));
        setHistoryHasMore(history.hasMore);
      }
    } catch (requestError) {
      setError(getSocketError(requestError));
    } finally {
      if (selectedConversationIdRef.current === conversation.id) {
        setLoadingHistory(false);
      }
    }
  };

  useEffect(() => {
    if (!token) return undefined;

    const socketUrl = import.meta.env.VITE_API_URL || window.location.origin;
    const socket = io(`${socketUrl}/chat`, {
      auth: { token },
      transports: ['websocket'],
    });
    socketRef.current = socket;
    setStatus('connecting');
    setLoadingConversations(true);
    setError('');

    socket.on('connect', () => setStatus('connecting'));
    socket.on('chat:ready', async () => {
      setStatus('connected');
      try {
        const loadedConversations = await emitWithAck(
          socket,
          'chat:conversations',
          {},
        );
        conversationsRef.current = loadedConversations;
        setConversations(loadedConversations);
        setLoadingConversations(false);

        const selectedId = selectedConversationIdRef.current;
        const nextConversation =
          loadedConversations.find((conversation) => conversation.id === selectedId)
          || loadedConversations[0];
        if (nextConversation) {
          void selectConversation(nextConversation, socket);
        } else {
          selectedConversationIdRef.current = null;
          setSelectedConversation(null);
          setMessages([]);
        }
      } catch (requestError) {
        setLoadingConversations(false);
        setError(getSocketError(requestError));
      }
    });
    socket.on('chat:message', (message) => {
      if (!message?.id) return;
      if (selectedConversationIdRef.current === message.conversationId) {
        setMessages((current) => mergeMessages(current, [message]));
      }
      const currentConversations = conversationsRef.current;
      const existing = currentConversations.find(
          (conversation) => conversation.id === message.conversationId,
        );
      if (!existing) {
        void emitWithAck(socket, 'chat:conversations', {})
          .then((loadedConversations) => {
            conversationsRef.current = loadedConversations;
            setConversations(loadedConversations);
            const incomingConversation = loadedConversations.find(
              (conversation) => conversation.id === message.conversationId,
            );
            if (
              incomingConversation &&
              selectedConversationIdRef.current === null
            ) {
              void selectConversation(incomingConversation, socket);
            }
          })
          .catch((requestError) => setError(getSocketError(requestError)));
        return;
      }
      const updatedConversations = [
          { ...existing, lastMessage: message, lastMessageAt: message.createdAt },
          ...currentConversations.filter(
            (conversation) => conversation.id !== message.conversationId,
          ),
        ];
      conversationsRef.current = updatedConversations;
      setConversations(updatedConversations);
    });
    socket.on('connect_error', () => {
      setStatus('disconnected');
      setLoadingConversations(false);
      setError('No se pudo conectar al chat. Verifica tu sesión e inténtalo de nuevo.');
    });
    socket.on('disconnect', (reason) => {
      setStatus('disconnected');
      if (reason === 'io server disconnect') {
        setError('El chat está disponible para cuentas con un perfil activo de hincha o jugador.');
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token]);

  useEffect(() => {
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const loadOlderHistory = async () => {
    const conversationId = selectedConversation?.id;
    const beforeMessageId = messages[0]?.id;
    const socket = socketRef.current;
    if (
      !conversationId
      || !beforeMessageId
      || !socket?.connected
      || loadingOlderHistory
    ) return;

    setLoadingOlderHistory(true);
    setError('');
    try {
      const history = await emitWithAck(socket, 'chat:history', {
        conversationId,
        beforeMessageId,
      });
      if (selectedConversationIdRef.current !== conversationId) return;
      const container = messagesContainerRef.current;
      const previousHeight = container?.scrollHeight ?? 0;
      const previousTop = container?.scrollTop ?? 0;
      skipAutoScrollRef.current = true;
      setMessages((current) => mergeMessages(history.messages, current));
      setHistoryHasMore(history.hasMore);
      requestAnimationFrame(() => {
        if (container) {
          container.scrollTop = previousTop + container.scrollHeight - previousHeight;
        }
      });
    } catch (requestError) {
      setError(getSocketError(requestError));
    } finally {
      setLoadingOlderHistory(false);
    }
  };

  const handleOpenConversation = async (event) => {
    event.preventDefault();
    const targetEmail = recipientEmail.trim();
    if (!targetEmail || openingConversation || !socketRef.current?.connected) return;

    setOpeningConversation(true);
    setError('');
    try {
      const conversation = await emitWithAck(socketRef.current, 'chat:open', {
        email: targetEmail,
      });
      const updatedConversations = [
        conversation,
        ...conversationsRef.current.filter((item) => item.id !== conversation.id),
      ];
      conversationsRef.current = updatedConversations;
      setConversations(updatedConversations);
      setRecipientEmail('');
      setShowNewConversation(false);
      await selectConversation(conversation);
    } catch (requestError) {
      setError(getSocketError(requestError));
    } finally {
      setOpeningConversation(false);
    }
  };

  const handleSend = async (event) => {
    event.preventDefault();
    const message = content.trim();
    if (
      !message
      || sending
      || !selectedConversation
      || !socketRef.current?.connected
    ) return;

    setSending(true);
    setError('');
    try {
      await emitWithAck(socketRef.current, 'chat:send', {
        conversationId: selectedConversation.id,
        content: message,
      });
      setContent((current) => (current === content ? '' : current));
    } catch (requestError) {
      setError(getSocketError(requestError));
    } finally {
      setSending(false);
    }
  };

  const recipientFor = (conversation) =>
    conversation.recipientEmail
    || (conversation.participantAEmail === email
      ? conversation.participantBEmail
      : conversation.participantAEmail);

  return (
    <section className="chat-page" aria-labelledby="chat-title">
      <header className="chat-heading">
        <div>
          <span className="chat-eyebrow"><MessageCircle size={16} /> MENSAJERÍA PRIVADA</span>
          <h1 id="chat-title">Chat individual</h1>
          <p>Conversa en privado con hinchas y jugadores registrados.</p>
        </div>
        <span className={`chat-connection chat-connection-${status}`} role="status">
          {status === 'connected' ? <Wifi size={16} /> : <WifiOff size={16} />}
          {status === 'connected' ? 'Conectado' : status === 'connecting' ? 'Conectando…' : 'Desconectado'}
        </span>
      </header>

      <div className="chat-workspace">
        <aside className={`chat-conversations${selectedConversation ? ' chat-conversations-mobile-hidden' : ''}`}>
          <div className="chat-list-heading">
            <div>
              <h2>Conversaciones</h2>
              <p>Solo tú y la otra persona</p>
            </div>
            <button
              className="btn btn-icon btn-secondary"
              type="button"
              aria-label="Iniciar conversación"
              title="Iniciar conversación"
              onClick={() => {
                setError('');
                setShowNewConversation((visible) => !visible);
              }}
              disabled={status !== 'connected'}
            >
              <Plus size={19} />
            </button>
          </div>

          {showNewConversation && (
            <form className="chat-new-conversation" onSubmit={handleOpenConversation}>
              <label htmlFor="chat-recipient-email">Correo del hincha o jugador</label>
              <input
                id="chat-recipient-email"
                type="email"
                value={recipientEmail}
                onChange={(event) => setRecipientEmail(event.target.value)}
                placeholder="persona@correo.com"
                maxLength={150}
                required
              />
              <button
                className="btn btn-primary"
                type="submit"
                disabled={!recipientEmail.trim() || openingConversation}
              >
                {openingConversation ? 'Buscando…' : 'Abrir chat'}
              </button>
            </form>
          )}

          <div className="chat-conversation-list" aria-label="Tus conversaciones">
            {loadingConversations ? (
              <p className="chat-list-state">Cargando conversaciones…</p>
            ) : conversations.length === 0 ? (
              <p className="chat-list-state">Aún no tienes conversaciones. Inicia una con el correo de otra persona.</p>
            ) : conversations.map((conversation) => (
              <button
                key={conversation.id}
                type="button"
                className={`chat-conversation-item${selectedConversation?.id === conversation.id ? ' chat-conversation-selected' : ''}`}
                onClick={() => void selectConversation(conversation)}
              >
                <span className="chat-contact-avatar" aria-hidden="true">
                  {recipientFor(conversation).charAt(0).toUpperCase()}
                </span>
                <span className="chat-conversation-copy">
                  <strong>{recipientFor(conversation)}</strong>
                  <span>{conversation.lastMessage?.content || 'Conversación iniciada'}</span>
                </span>
                {conversation.lastMessage?.createdAt && (
                  <time>{formatMessageTime(conversation.lastMessage.createdAt)}</time>
                )}
              </button>
            ))}
          </div>
        </aside>

        <div className={`chat-thread${!selectedConversation ? ' chat-thread-no-selection' : ''}`}>
          {selectedConversation ? (
            <>
              <header className="chat-thread-heading">
                <button
                  type="button"
                  className="btn btn-icon btn-secondary chat-back-button"
                  aria-label="Volver a conversaciones"
                  onClick={() => {
                    selectedConversationIdRef.current = null;
                    setSelectedConversation(null);
                  }}
                >
                  <ArrowLeft size={18} />
                </button>
                <span className="chat-contact-avatar" aria-hidden="true">
                  {recipientFor(selectedConversation).charAt(0).toUpperCase()}
                </span>
                <div>
                  <h2>{recipientFor(selectedConversation)}</h2>
                  <p>Conversación privada</p>
                </div>
              </header>

              <div ref={messagesContainerRef} className="chat-messages" aria-live="polite" aria-label="Mensajes de la conversación">
                {historyHasMore && !loadingHistory && (
                  <button
                    className="chat-load-older"
                    type="button"
                    onClick={() => void loadOlderHistory()}
                    disabled={loadingOlderHistory}
                  >
                    {loadingOlderHistory ? 'Cargando…' : 'Cargar mensajes anteriores'}
                  </button>
                )}
                {loadingHistory ? (
                  <div className="chat-empty">Cargando historial…</div>
                ) : messages.length === 0 ? (
                  <div className="chat-empty">
                    <MessageCircle size={28} />
                    <strong>Esta conversación es privada</strong>
                    <span>Envía el primer mensaje a {recipientFor(selectedConversation)}.</span>
                  </div>
                ) : messages.map((message) => {
                  const isOwnMessage = String(message.senderEmail).trim().toLowerCase() === email;
                  return (
                    <article
                      key={message.id}
                      className={`chat-message${isOwnMessage ? ' chat-message-own' : ''}`}
                    >
                      <div className="chat-message-meta">
                        <strong>{isOwnMessage ? 'Tú' : message.senderEmail}</strong>
                        <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
                      </div>
                      <p>{message.content}</p>
                    </article>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              <form className="chat-composer" onSubmit={handleSend}>
                <label className="chat-sr-only" htmlFor="chat-message">Escribe un mensaje</label>
                <textarea
                  id="chat-message"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Escribe un mensaje…"
                  maxLength={1000}
                  rows={2}
                  disabled={status !== 'connected' || sending}
                />
                <div className="chat-composer-actions">
                  <span>{content.length}/1000 · Enter para enviar</span>
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={!content.trim() || status !== 'connected' || sending}
                  >
                    <Send size={16} />
                    Enviar
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="chat-empty chat-thread-empty">
              <MessageCircle size={32} />
              <strong>Selecciona una conversación</strong>
              <span>O inicia una nueva con el correo electrónico de un hincha o jugador.</span>
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => setShowNewConversation(true)}
                disabled={status !== 'connected'}
              >
                <Plus size={16} />
                Nueva conversación
              </button>
            </div>
          )}
          {error && <p className="chat-error" role="alert">{error}</p>}
        </div>
      </div>
    </section>
  );
}
