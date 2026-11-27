<script setup>
import { nextTick, onMounted, reactive, ref } from 'vue'
import { io } from 'socket.io-client'

const apiUrl = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? window.location.origin : 'http://localhost:3000')

const mode = ref('login')
const user = ref(null)
const busy = ref(false)
const message = ref('')
const error = ref('')
const searchQuery = ref('')
const searchResults = ref([])
const recentConversations = ref([])
const onlineUserIds = ref(new Set())
const searching = ref(false)
const hasSearched = ref(false)
const searchError = ref('')
const activeConversation = ref(null)
const openingChatId = ref(null)
const conversationError = ref('')
const chatNotice = ref('')
const messages = ref([])
const messageDraft = ref('')
const messagesLoading = ref(false)
const sendingMessage = ref(false)
const socketConnected = ref(false)
const chatReady = ref(false)
const socketError = ref('')
const messagesContainer = ref(null)
const partnerTyping = ref(false)
const confirmation = reactive({
  open: false,
  title: '',
  description: '',
  confirmText: 'Confirm',
  busy: false,
  error: '',
  action: null,
})
const cancelConfirmationButton = ref(null)
let socket = null
let typingTimer = null
let remoteTypingTimer = null
let hasSentTyping = false

const form = reactive({
  displayName: '',
  username: '',
  email: '',
  password: '',
})

async function requestApi(path, options = {}) {
  const response = await fetch(`${apiUrl}/api/v1${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.message || 'Something went wrong. Please try again.')
  }
  return data
}

async function request(path, options = {}) {
  return requestApi(`/users${path}`, options)
}

async function loadProfile() {
  try {
    const data = await request('/profile')
    user.value = data.user
    connectSocket()
    loadRecentConversations()
  } catch {
    try {
      // If the short-lived access cookie expired, ask the server for a fresh one.
      await request('/refresh-token', { method: 'POST' })
      const data = await request('/profile')
      user.value = data.user
      connectSocket()
      loadRecentConversations()
    } catch {
      // A fresh visitor or an expired session should see the login screen.
      user.value = null
    }
  }
}

function changeMode(nextMode) {
  mode.value = nextMode
  message.value = ''
  error.value = ''
}

async function submitForm() {
  busy.value = true
  message.value = ''
  error.value = ''

  try {
    if (mode.value === 'register') {
      await request('/register', {
        method: 'POST',
        body: JSON.stringify({
          displayName: form.displayName,
          username: form.username,
          email: form.email,
          password: form.password,
        }),
      })
      changeMode('login')
      message.value = 'Account created. You can log in now.'
    } else {
      await request('/login', {
        method: 'POST',
        body: JSON.stringify({
          email: form.email,
          password: form.password,
        }),
      })
      const data = await request('/profile')
      user.value = data.user
      connectSocket()
      loadRecentConversations()
    }
    form.password = ''
  } catch (requestError) {
    error.value = requestError.message
  } finally {
    busy.value = false
  }
}

function requestLogout() {
  askForConfirmation({
    title: 'Log out?',
    description: 'You will be signed out of this chat app on this browser.',
    confirmText: 'Log out',
    action: logout,
  })
}

function askForConfirmation({ title, description, confirmText, action }) {
  confirmation.open = true
  confirmation.title = title
  confirmation.description = description
  confirmation.confirmText = confirmText
  confirmation.error = ''
  confirmation.action = action
  nextTick(() => cancelConfirmationButton.value?.focus())
}

function closeConfirmation() {
  if (confirmation.busy) return
  confirmation.open = false
  confirmation.error = ''
  confirmation.action = null
}

async function confirmAction() {
  if (!confirmation.action || confirmation.busy) return
  confirmation.busy = true
  confirmation.error = ''
  try {
    await confirmation.action()
    confirmation.open = false
    confirmation.action = null
  } catch (actionError) {
    confirmation.error = actionError.message || 'The action could not be completed.'
  } finally {
    confirmation.busy = false
  }
}

async function logout() {
  busy.value = true
  error.value = ''
  try {
    stopTyping()
    await request('/logout', { method: 'POST' })
    socket?.disconnect()
    socket = null
    socketConnected.value = false
    chatReady.value = false
    user.value = null
    activeConversation.value = null
    messages.value = []
    messageDraft.value = ''
    recentConversations.value = []
    onlineUserIds.value = new Set()
    conversationError.value = ''
    chatNotice.value = ''
    form.password = ''
    message.value = 'You have logged out.'
  } finally {
    busy.value = false
  }
}

function requestDeleteMessage(message) {
  askForConfirmation({
    title: 'Delete this message?',
    description: 'It will be removed for both participants and replaced with a deleted-message note.',
    confirmText: 'Delete message',
    action: () => deleteMessage(message),
  })
}

async function deleteMessage(message) {
  const result = await requestApi(
    `/conversations/${message.conversationId}/messages/${message.id}`,
    { method: 'DELETE' },
  )
  applyMessageDeleted(result.deletedMessage)
}

function applyMessageDeleted({ conversationId, messageId, deletedAt }) {
  if (activeConversation.value?.id === conversationId) {
    messages.value = messages.value.map((message) =>
      message.id === messageId ? { ...message, content: null, deletedAt } : message,
    )
  }
  recentConversations.value = recentConversations.value.map((conversation) =>
    conversation.id === conversationId && conversation.lastMessage?.id === messageId
      ? { ...conversation, lastMessage: { ...conversation.lastMessage, content: null, deletedAt } }
      : conversation,
  )
}

function requestDeleteConversation() {
  if (!activeConversation.value) return
  askForConfirmation({
    title: 'Delete this chat for both people?',
    description: 'The conversation and all of its messages will be permanently removed for you and the other participant.',
    confirmText: 'Delete for both',
    action: deleteConversation,
  })
}

async function deleteConversation() {
  const conversationId = activeConversation.value?.id
  if (!conversationId) return
  await requestApi(`/conversations/${conversationId}`, { method: 'DELETE' })
  removeConversationFromView(conversationId)
  chatNotice.value = 'The conversation was deleted for both participants.'
}

function removeConversationFromView(conversationId) {
  recentConversations.value = recentConversations.value.filter(
    (conversation) => conversation.id !== conversationId,
  )
  if (activeConversation.value?.id === conversationId) {
    stopTyping()
    activeConversation.value = null
    messages.value = []
    messageDraft.value = ''
    chatReady.value = false
    partnerTyping.value = false
  }
}

async function searchPeople() {
  const query = searchQuery.value.trim()
  if (query.length < 2) {
    searchError.value = 'Enter at least 2 characters to search.'
    searchResults.value = []
    hasSearched.value = false
    return
  }

  searching.value = true
  searchError.value = ''
  conversationError.value = ''
  hasSearched.value = false
  try {
    const data = await request(`/search?q=${encodeURIComponent(query)}`)
    searchResults.value = data.users
    for (const person of data.users) updateOnlineStatus(person.id, person.isOnline)
    hasSearched.value = true
  } catch (requestError) {
    searchError.value = requestError.message
  } finally {
    searching.value = false
  }
}

async function openConversation(person) {
  openingChatId.value = person.id
  conversationError.value = ''
  try {
    const data = await requestApi('/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ userId: person.id }),
    })
    await showConversation(data.conversation.id, data.participant)
    await loadRecentConversations()
  } catch (requestError) {
    conversationError.value = requestError.message
  } finally {
    openingChatId.value = null
  }
}

async function openRecentConversation(conversation) {
  openingChatId.value = conversation.id
  conversationError.value = ''
  try {
    await showConversation(conversation.id, conversation.participant)
  } catch (requestError) {
    conversationError.value = requestError.message
  } finally {
    openingChatId.value = null
  }
}

async function showConversation(conversationId, participant) {
  chatNotice.value = ''
  stopTyping()
  partnerTyping.value = false
  if (remoteTypingTimer) window.clearTimeout(remoteTypingTimer)
  remoteTypingTimer = null
  socketError.value = ''
  messagesLoading.value = true
  try {
    const history = await requestApi(`/conversations/${conversationId}/messages`)
    activeConversation.value = { id: conversationId, participant }
    messages.value = history.messages
    chatReady.value = false
    joinConversation(conversationId)
    await scrollMessagesToBottom()
  } finally {
    messagesLoading.value = false
  }
}

function closeConversation() {
  stopTyping()
  partnerTyping.value = false
  if (remoteTypingTimer) window.clearTimeout(remoteTypingTimer)
  remoteTypingTimer = null
  activeConversation.value = null
}

async function loadRecentConversations() {
  try {
    const data = await requestApi('/conversations')
    recentConversations.value = data.conversations
    for (const conversation of data.conversations) {
      updateOnlineStatus(conversation.participant.id, conversation.isOnline)
    }
    joinRecentConversationRooms()
  } catch (requestError) {
    conversationError.value = requestError.message
  }
}

function updateOnlineStatus(userId, isOnline) {
  const nextOnlineUsers = new Set(onlineUserIds.value)
  if (isOnline) nextOnlineUsers.add(userId)
  else nextOnlineUsers.delete(userId)
  onlineUserIds.value = nextOnlineUsers

  searchResults.value = searchResults.value.map((person) =>
    person.id === userId ? { ...person, isOnline } : person,
  )
  recentConversations.value = recentConversations.value.map((conversation) =>
    conversation.participant.id === userId ? { ...conversation, isOnline } : conversation,
  )

  if (activeConversation.value?.participant.id === userId) {
    activeConversation.value = {
      ...activeConversation.value,
      participant: { ...activeConversation.value.participant, isOnline },
    }
  }
}

function isUserOnline(userId) {
  return onlineUserIds.value.has(userId)
}

function joinRecentConversationRooms() {
  if (!socket?.connected) return
  for (const conversation of recentConversations.value) {
    if (conversation.id !== activeConversation.value?.id) {
      socket.emit('conversation:join', conversation.id)
    }
  }
}

function joinConversation(conversationId) {
  if (!socket?.connected) return

  const join = () => {
    socket?.emit('conversation:join', conversationId, (response) => {
      if (response?.error) {
        chatReady.value = false
        socketError.value = response.error
      } else {
        chatReady.value = true
        socketError.value = ''
      }
    })
  }

  join()
}

function connectSocket() {
  if (socket) return

  socket = io(apiUrl, {
    autoConnect: false,
    withCredentials: true,
    transports: ['websocket'],
  })

  socket.on('connect', () => {
    socketConnected.value = true
    chatReady.value = false
    socketError.value = ''
    if (activeConversation.value) joinConversation(activeConversation.value.id)
    joinRecentConversationRooms()
  })
  socket.on('disconnect', (reason) => {
    socketConnected.value = false
    chatReady.value = false
    partnerTyping.value = false
    hasSentTyping = false
    if (typingTimer) window.clearTimeout(typingTimer)
    if (remoteTypingTimer) window.clearTimeout(remoteTypingTimer)
    typingTimer = null
    remoteTypingTimer = null
    if (reason === 'io server disconnect') {
      const disconnectedSocket = socket
      window.setTimeout(() => {
        // Refreshing a session disconnects old sockets; reconnect with the new cookie.
        if (user.value && socket === disconnectedSocket) socket.connect()
      }, 500)
    }
  })
  socket.on('auth:logout', () => {
    stopTyping()
    socket?.disconnect()
    socket = null
    socketConnected.value = false
    chatReady.value = false
    user.value = null
    activeConversation.value = null
    messages.value = []
    messageDraft.value = ''
    recentConversations.value = []
    onlineUserIds.value = new Set()
    chatNotice.value = ''
  })
  socket.on('connect_error', () => {
    socketConnected.value = false
    chatReady.value = false
    socketError.value = 'Live chat could not connect. Please log in again or refresh the page.'
  })
  socket.on('message:new', (message) => {
    if (activeConversation.value?.id === message.conversationId && message.senderId === activeConversation.value.participant.id) {
      partnerTyping.value = false
    }
    if (activeConversation.value?.id === message.conversationId) {
      messages.value.push(message)
      scrollMessagesToBottom()
    }
    recentConversations.value = recentConversations.value.map((conversation) =>
      conversation.id === message.conversationId
        ? { ...conversation, lastMessage: message }
        : conversation,
    ).sort((first, second) => {
      const firstDate = first.lastMessage?.createdAt ?? first.createdAt
      const secondDate = second.lastMessage?.createdAt ?? second.createdAt
      return new Date(secondDate) - new Date(firstDate)
    })
  })
  socket.on('message:deleted', (event) => {
    applyMessageDeleted(event)
  })
  socket.on('conversation:deleted', ({ conversationId }) => {
    removeConversationFromView(conversationId)
    chatNotice.value = 'This conversation was deleted by the other participant.'
  })
  socket.on('presence:update', ({ userId, isOnline }) => {
    updateOnlineStatus(userId, isOnline)
    if (activeConversation.value?.participant.id === userId && !isOnline) {
      partnerTyping.value = false
    }
  })
  socket.on('typing:update', ({ conversationId, userId, isTyping }) => {
    if (
      activeConversation.value?.id !== conversationId ||
      activeConversation.value?.participant.id !== userId
    ) {
      return
    }

    partnerTyping.value = isTyping
    if (remoteTypingTimer) window.clearTimeout(remoteTypingTimer)
    if (isTyping) {
      remoteTypingTimer = window.setTimeout(() => {
        partnerTyping.value = false
      }, 3000)
    }
  })

  socket.connect()
}

function handleMessageTyping() {
  const conversationId = activeConversation.value?.id
  if (!conversationId || !chatReady.value || !socket?.connected) return

  if (!messageDraft.value.trim()) {
    stopTyping()
    return
  }

  if (!hasSentTyping) {
    socket.emit('typing:start', { conversationId })
    hasSentTyping = true
  }

  if (typingTimer) window.clearTimeout(typingTimer)
  typingTimer = window.setTimeout(stopTyping, 1100)
}

function stopTyping() {
  if (typingTimer) window.clearTimeout(typingTimer)
  typingTimer = null

  if (hasSentTyping && activeConversation.value && socket?.connected) {
    socket.emit('typing:stop', { conversationId: activeConversation.value.id })
  }
  hasSentTyping = false
}

function sendMessage() {
  const content = messageDraft.value.trim()
  if (!content || !chatReady.value || !socket?.connected || !activeConversation.value) return

  stopTyping()
  sendingMessage.value = true
  socket.timeout(5000).emit(
    'message:send',
    { conversationId: activeConversation.value.id, content },
    (timeoutError, response) => {
      sendingMessage.value = false
      if (timeoutError) {
        socketError.value = 'The message did not reach the server. Please try again.'
      } else if (response?.error) {
        socketError.value = response.error
      } else {
        messageDraft.value = ''
        socketError.value = ''
      }
    },
  )
}

async function scrollMessagesToBottom() {
  await nextTick()
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
  }
}

function formatMessageTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

onMounted(loadProfile)
</script>

<template>
  <main v-if="user" class="messenger-page">
    <div class="messenger-shell">
      <aside class="chat-sidebar" :class="{ 'sidebar-mobile-hidden': activeConversation }">
        <header class="sidebar-brand">
          <div class="brand-mark small-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path
                d="M5 5.75A2.75 2.75 0 0 1 7.75 3h8.5A2.75 2.75 0 0 1 19 5.75v6.5A2.75 2.75 0 0 1 16.25 15H11l-4.5 3v-3.2A2.75 2.75 0 0 1 5 12.25v-6.5Z"
                stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
              <path d="M9 9h.01M12 9h.01M15 9h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
          </div>
          <span class="brand-name">Chatter<span>YOUR SPACE TO TALK</span></span>
          <span class="brand-live-dot" :class="{ offline: !socketConnected }"
            :title="socketConnected ? 'Online' : 'Offline'"></span>
        </header>

        <div class="sidebar-profile">
          <div class="profile-avatar">{{ user.displayName.slice(0, 1).toUpperCase() }}</div>
          <div class="profile-copy">
            <strong>{{ user.displayName }}</strong>
            <span>{{ user.email }}</span>
          </div>
          <span class="online-indicator" :class="{ offline: !socketConnected }"
            :title="socketConnected ? 'Online' : 'Offline'"></span>
        </div>
        <p v-if="chatNotice" class="notice success sidebar-error" role="status">{{ chatNotice }}</p>

        <div class="sidebar-title-row">
          <div>
            <h1>Find people</h1>
            <p>Start a conversation</p>
          </div>
          <span class="sidebar-title-icon" aria-hidden="true">⌕</span>
        </div>

        <form class="sidebar-search" @submit.prevent="searchPeople">
          <label class="visually-hidden" for="people-query">Search by name or email</label>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" stroke-width="1.8" />
            <path d="m16 16 4.2 4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <input id="people-query" v-model="searchQuery" type="search" minlength="2" placeholder="Name or email…"
            autocomplete="off" />
          <button type="submit" :disabled="searching" :aria-label="searching ? 'Searching' : 'Search people'">
            {{ searching ? '…' : '↵' }}
          </button>
        </form>
        <p class="search-caption">Search results</p>
        <p v-if="searchError || conversationError" class="notice error sidebar-error" role="alert">
          {{ searchError || conversationError }}
        </p>

        <div v-if="searchResults.length" class="people-list">
          <button v-for="person in searchResults" :key="person.id" class="person-button"
            :class="{ selected: activeConversation?.participant.id === person.id }" type="button"
            :disabled="openingChatId === person.id" @click="openConversation(person)">
            <span class="recent-avatar-wrap">
              <span class="person-avatar">{{ person.displayName.slice(0, 1).toUpperCase() }}</span>
              <span class="presence-dot" :class="{ online: isUserOnline(person.id) }"></span>
            </span>
            <span class="person-details">
              <strong>{{ person.displayName }}</strong>
              <span>@{{ person.username }}</span>
            </span>
            <span class="open-chat-label">{{ openingChatId === person.id ? '…' : 'Chat' }}</span>
          </button>
        </div>
        <div v-else class="sidebar-empty">
          <div class="sidebar-empty-icon" aria-hidden="true">⌕</div>
          <p>{{ hasSearched ? 'No people found' : 'Search by name or email to find someone.' }}</p>
        </div>

        <div class="recent-heading">
          <span>RECENT CHATS</span>
          <span>{{ recentConversations.length }}</span>
        </div>
        <div v-if="recentConversations.length" class="recent-list">
          <button v-for="conversation in recentConversations" :key="conversation.id" class="recent-chat-button"
            :class="{ selected: activeConversation?.id === conversation.id }" type="button"
            :disabled="openingChatId === conversation.id" @click="openRecentConversation(conversation)">
            <span class="recent-avatar-wrap">
              <span class="person-avatar">{{ conversation.participant.displayName.slice(0, 1).toUpperCase() }}</span>
              <span class="presence-dot" :class="{ online: isUserOnline(conversation.participant.id) }"></span>
            </span>
            <span class="recent-details">
              <strong>{{ conversation.participant.displayName }}</strong>
              <span>{{ conversation.lastMessage?.deletedAt ? 'Message deleted' : conversation.lastMessage?.content ||
                'Start a conversation' }}</span>
            </span>
            <time v-if="conversation.lastMessage">{{ formatMessageTime(conversation.lastMessage.createdAt) }}</time>
          </button>
        </div>
        <p v-else class="recent-empty">Your conversations will appear here.</p>

        <footer class="sidebar-footer">
          <div class="footer-avatar">{{ user.displayName.slice(0, 1).toUpperCase() }}</div>
          <div class="profile-copy">
            <strong>{{ user.displayName }}</strong>
            <span>Personal account</span>
          </div>
          <button class="logout-button" type="button" :disabled="busy" aria-label="Log out" title="Log out"
            @click="requestLogout">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M10 4H6.75A1.75 1.75 0 0 0 5 5.75v12.5A1.75 1.75 0 0 0 6.75 20H10M14 8l4 4-4 4m4-4H9"
                stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </footer>
        <p v-if="error" class="notice error sidebar-error" role="alert">{{ error }}</p>
      </aside>

      <section class="chat-panel" :class="{ 'chat-panel-mobile-hidden': !activeConversation }">
        <template v-if="activeConversation">
          <header class="chat-topbar">
            <button class="mobile-back" type="button" aria-label="Back to people" @click="closeConversation">←</button>
            <div class="chat-person-avatar">{{ activeConversation.participant.displayName.slice(0, 1).toUpperCase() }}
            </div>
            <div class="chat-person-copy">
              <h2>{{ activeConversation.participant.displayName }}</h2>
              <span>@{{ activeConversation.participant.username }}</span>
            </div>
            <div class="chat-topbar-status" :class="{ connected: isUserOnline(activeConversation.participant.id) }">
              <span></span>{{ isUserOnline(activeConversation.participant.id) ? 'Online' : 'Offline' }}
            </div>
            <button class="chat-delete-button" type="button" title="Delete chat for both participants"
              aria-label="Delete chat for both participants" @click="requestDeleteConversation">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v6m4-6v6" stroke="currentColor" stroke-width="1.7"
                  stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
          </header>

          <div class="chat-date-label"><span>DIRECT MESSAGE</span></div>
          <p v-if="socketError" class="notice error chat-error" role="alert">{{ socketError }}</p>
          <div ref="messagesContainer" class="messages" aria-live="polite">
            <p v-if="messagesLoading" class="message-empty">Loading messages…</p>
            <p v-else-if="messages.length === 0" class="message-empty">No messages yet. Say hello!</p>
            <article v-for="message in messages" :key="message.id" class="message-row"
              :class="{ mine: message.senderId === user.id }">
              <div v-if="message.senderId !== user.id" class="message-avatar">{{ message.sender.displayName.slice(0,
                1).toUpperCase() }}</div>
              <div class="message-bubble">
                <strong v-if="message.senderId !== user.id">{{ message.sender.displayName }}</strong>
                <button v-if="message.senderId === user.id && !message.deletedAt" class="delete-message-button"
                  type="button" :aria-label="'Delete message sent at ' + formatMessageTime(message.createdAt)"
                  title="Delete message" @click="requestDeleteMessage(message)">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v6m4-6v6" stroke="currentColor" stroke-width="1.7"
                      stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </button>
                <p v-if="message.deletedAt" class="deleted-message">This message was deleted</p>
                <p v-else>{{ message.content }}</p>
                <time :datetime="message.createdAt">{{ formatMessageTime(message.createdAt) }}</time>
              </div>
            </article>
            <div v-if="partnerTyping" class="typing-row" aria-live="polite">
              <div class="message-avatar">{{ activeConversation.participant.displayName.slice(0, 1).toUpperCase() }}
              </div>
              <div class="typing-bubble">
                <span class="typing-dots"><i></i><i></i><i></i></span>
                <span>{{ activeConversation.participant.displayName }} is typing</span>
              </div>
            </div>
          </div>

          <footer class="chat-footer">
            <form class="message-composer" @submit.prevent="sendMessage">
              <input v-model="messageDraft" maxlength="2000" placeholder="Write a message…" aria-label="Write a message"
                :disabled="!chatReady || sendingMessage" @input="handleMessageTyping" />
              <button type="submit" :disabled="!chatReady || sendingMessage || !messageDraft.trim()"
                aria-label="Send message">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="m4 4 16 8-16 8 3-8-3-8Zm3 8h13" stroke="currentColor" stroke-width="1.8"
                    stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </button>
            </form>
            <p>{{ chatReady ? 'Live connection ready · Messages saved automatically' : 'Connecting to live chat…' }}</p>
          </footer>
        </template>

        <div v-else class="chat-welcome">
          <div class="welcome-art">
            <div class="art-orbit orbit-one"></div>
            <div class="art-orbit orbit-two"></div>
            <div class="art-bubble bubble-back">…</div>
            <div class="art-bubble bubble-front">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 5.75A2.75 2.75 0 0 1 7.75 3h8.5A2.75 2.75 0 0 1 19 5.75v6.5A2.75 2.75 0 0 1 16.25 15H11l-4.5 3v-3.2A2.75 2.75 0 0 1 5 12.25v-6.5Z"
                  stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
              </svg>
            </div>
            <span class="art-spark spark-one">✦</span>
            <span class="art-spark spark-two">✦</span>
          </div>
          <p class="welcome-eyebrow">A LITTLE MORE CONNECTED</p>
          <h2>Your conversations start here</h2>
          <p>Search for someone by name or email, then choose <strong>Chat</strong> to say hello.</p>
          <div class="welcome-tip"><span>✧</span> Your messages are saved so you can come back to them.</div>
        </div>
      </section>
    </div>
  </main>

  <main v-else class="auth-page">
    <section class="auth-card">
      <div class="brand-mark" aria-hidden="true">✦</div>
      <p class="eyebrow">YOUR SPACE TO TALK</p>
      <h1>{{ mode === 'login' ? 'Welcome back' : 'Create your account' }}</h1>
      <p class="subtitle">
        {{ mode === 'login' ? 'Log in to continue to your chats.' : 'A few details and you’re ready to get started.' }}
      </p>

      <form class="auth-form" @submit.prevent="submitForm">
        <template v-if="mode === 'register'">
          <label>
            <span>Display name</span>
            <input v-model="form.displayName" autocomplete="name" placeholder="How people will see you" required />
          </label>
          <label>
            <span>Username</span>
            <input v-model="form.username" autocomplete="username" placeholder="Choose a unique username" required />
          </label>
        </template>
        <label>
          <span>Email</span>
          <input v-model="form.email" type="email" autocomplete="email" placeholder="you@example.com" required />
        </label>
        <label>
          <span>Password</span>
          <input v-model="form.password" type="password"
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" minlength="8"
            placeholder="At least 8 characters" required />
        </label>

        <p v-if="message" class="notice success" role="status">{{ message }}</p>
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <button class="primary-button" :disabled="busy" type="submit">
          {{ busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account' }}
        </button>
      </form>

      <p class="switch-mode">
        {{ mode === 'login' ? 'New here?' : 'Already have an account?' }}
        <button class="text-button" type="button" @click="changeMode(mode === 'login' ? 'register' : 'login')">
          {{ mode === 'login' ? 'Create an account' : 'Log in' }}
        </button>
      </p>
    </section>
  </main>

  <div v-if="confirmation.open" class="confirm-overlay" tabindex="-1" @click.self="closeConfirmation"
    @keydown.esc="closeConfirmation">
    <section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title"
      aria-describedby="confirm-description">
      <div class="confirm-icon" aria-hidden="true">!</div>
      <h2 id="confirm-title">{{ confirmation.title }}</h2>
      <p id="confirm-description">{{ confirmation.description }}</p>
      <p v-if="confirmation.error" class="notice error confirm-error" role="alert">{{ confirmation.error }}</p>
      <div class="confirm-actions">
        <button ref="cancelConfirmationButton" type="button" class="cancel-confirm" :disabled="confirmation.busy"
          @click="closeConfirmation">
          Cancel
        </button>
        <button type="button" class="danger-confirm" :disabled="confirmation.busy" @click="confirmAction">
          {{ confirmation.busy ? 'Please wait…' : confirmation.confirmText }}
        </button>
      </div>
    </section>
  </div>
</template>
