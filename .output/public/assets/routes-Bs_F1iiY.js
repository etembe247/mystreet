const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/street-CISizMaj.js","assets/rolldown-runtime-CbXtAM7H.js","assets/index-DtfvT1f6.js","assets/react-GitiQ0dt.js","assets/supabase-C516I8Jm.js","assets/ui-DedY_q9Z.js","assets/map-Dht8T6Fs.js","assets/payments-Dwc1rP5q.js","assets/groups-BI_WvhWE.js","assets/auth-Js37fgLN.js"])))=>i.map(i=>d[i]);
import{n as e}from"./rolldown-runtime-CbXtAM7H.js";import{t}from"./react-GitiQ0dt.js";import{n,t as r}from"./index-DtfvT1f6.js";var i=e(t()),a=`<div class="app-shell" id="app">
    <header class="topbar">
      <div class="brand-lockup">
        <div class="brand-mark"><span></span><span></span><span></span></div>
        <div>
          <div class="brand-name">MY STREET</div>
          <div class="brand-tagline">One street, one people.</div>
        </div>
      </div>
      <div class="topbar-section" id="topbarSection">Home</div>
      <button class="icon-button status-button" id="topbarCommunity" aria-label="Your community"><span class="status-dot"></span><span id="topbarCommunityName">PICK COMMUNITY</span></button>
    </header>

    <aside class="shell-drawer" id="shellDrawer" aria-label="Sections">
      <div class="drawer-brand">
        <div class="brand-mark"><span></span><span></span><span></span></div>
        <div>
          <div class="brand-name">MY STREET</div>
          <div class="brand-tagline">One street, one people.</div>
        </div>
      </div>
      <p class="drawer-label">YOUR STREET</p>
      <nav class="drawer-nav">
        <button type="button" class="drawer-item active" data-drawer-tab="home"><svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7" /><path d="M5 10v10h5v-6h4v6h5V10" /></svg><span>Home</span></button>
        <button type="button" class="drawer-item" data-drawer-tab="map"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg><span>Map</span></button>
        <button type="button" class="drawer-item" data-drawer-tab="chat"><svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-7.5A7.5 7.5 0 0 1 10.5 6h2A7.5 7.5 0 0 1 20 13.5z" /><path d="M8 12h8m-8 3h5" /></svg><span>Chat</span></button>
        <button type="button" class="drawer-item" data-drawer-tab="profile"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg><span>Profile</span></button>
      </nav>
      <p class="drawer-label">NEIGHBOURHOOD</p>
      <div class="drawer-nav">
        <button type="button" class="drawer-item" id="drawerGroups"><span>Groups</span></button>
        <button type="button" class="drawer-item" id="drawerDesk"><span>Community desk</span></button>
        <button type="button" class="drawer-item" id="drawerBusiness"><span>My Business</span></button>
        <button type="button" class="drawer-item" id="drawerVerification"><span>Verification</span></button>
        <button type="button" class="drawer-item" id="drawerAdmin"><span>Moderation</span></button>
      </div>
      <div class="drawer-footer">
        <span class="drawer-label">COMMUNITY</span>
        <strong id="drawerCommunity">None yet</strong>
        <button type="button" id="drawerChangeCommunity">Change street</button>
      </div>
    </aside>

    <main class="main-content">
      <section class="view active" id="view-home">
        <div class="section-heading">
          <div>
            <p class="eyebrow" id="homeEyebrow">YOUR STREET</p>
            <h1>Home</h1>
          </div><button class="primary-icon-button" id="newPostButton" aria-label="Create a post"><svg viewBox="0 0 24 24">
              <path d="M12 5v14M5 12h14" />
            </svg></button>
        </div>
        <div class="search-wrap"><svg viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="m16 16 4 4" />
          </svg><input id="feedSearch" type="search" placeholder="Search posts" autocomplete="off" /></div>
        <div class="offline-banner">
          <div class="banner-icon"><svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7M5 10v10h14V10" /></svg></div>
          <div><strong>Your street has its own internet.</strong><span>News, buying and selling, help and reports from people near you.</span></div><span class="banner-live"><i></i> LIVE</span>
        </div>
        <div class="platform-notice hidden" id="platformNotice" role="status"></div>
        <div class="community-desk" id="communityStrip">
          <div class="community-desk-head">
            <div><strong>Community desk</strong><span id="deskHighlight">Notices, reports, polls and opportunities</span></div>
            <span class="biz-badge" id="deskBadge">0</span>
          </div>
          <div class="desk-chips">
            <button type="button" class="desk-chip" data-desk="notices">Notices</button>
            <button type="button" class="desk-chip" data-desk="issues">Report an issue</button>
            <button type="button" class="desk-chip" data-desk="polls">Polls</button>
            <button type="button" class="desk-chip" data-desk="board">Opportunities</button>
          </div>
        </div>
        <div class="feed-scope" id="feedScope"><button type="button" class="selected" data-scope="street">My street</button><button type="button" data-scope="following">Communities I follow</button></div>
        <div class="discovery-tabs feed-filters" id="feedFilters"></div>
        <div class="list-heading"><span id="feedHeading">LATEST</span><span id="postCount">0 posts</span></div>
        <div class="conversation-list" id="feedList"></div>
        <button class="button-secondary full-width hidden" id="feedMore" type="button">Load more posts</button>
        <div class="empty-state hidden" id="emptyFeed">
          <div class="empty-art"><div class="empty-bubble">···</div></div>
          <h2 id="emptyFeedTitle">Your street starts here</h2>
          <p id="emptyFeedText">Be the first to share something with your community.</p><div id="emptyFeedGroups"></div><button class="button-primary" id="emptyFeedAction">Create a post</button>
        </div>
      </section>

      <section class="view map-view" id="view-map"><div id="etembeMapRoot" class="etembe-map-root"></div></section>

      <section class="view" id="view-chat">
        <div class="section-heading"><div><p class="eyebrow">YOUR PEOPLE</p><h1>Chat</h1></div><button class="primary-icon-button" id="newChatButton" aria-label="Start a new chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg></button></div>
        <div class="search-wrap"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></svg><input id="chatSearch" type="search" placeholder="Search chats" autocomplete="off" /></div>
        <div class="discovery-tabs" id="chatFilters"><button class="discovery-tab selected" data-chat-filter="all">All</button><button class="discovery-tab" data-chat-filter="community">Groups</button><button class="discovery-tab" data-chat-filter="direct">Personal</button></div>
        <div class="conversation-list" id="chatList"></div>
        <div class="empty-state" id="emptyChat"><div class="empty-art"><div class="empty-bubble">···</div></div><h2 id="emptyChatTitle">No chats yet</h2><p id="emptyChatText">Start a community group or send a personal message to a neighbour.</p><button class="button-primary" id="emptyChatAction" type="button">Start a chat</button></div>
      </section>

      <section class="view" id="view-profile">
        <div class="section-heading"><div><p class="eyebrow">YOUR ACCOUNT</p><h1>Profile</h1></div></div>
        <div class="profile-card">
          <div class="profile-avatar" id="profileAvatar">M</div>
          <div class="profile-ident"><span class="profile-label">SIGNED IN AS</span><strong id="profileName">—</strong><span id="profileUsername"></span><span id="profileEmail"></span></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Identity</div><label class="field-label" for="displayNameInput">Your name</label>
          <div class="setting-input-row"><input id="displayNameInput" maxlength="40" placeholder="What should people call you?" /><button id="saveNameButton" class="button-primary small-button">Save</button></div>
          <label class="field-label" for="usernameInput" style="margin-top:12px">Username</label>
          <div class="setting-input-row"><input id="usernameInput" maxlength="20" placeholder="e.g. etembe_peter" autocapitalize="none" /><button id="claimUsernameButton" class="button-primary small-button">Claim</button></div>
          <p class="tiny-note">People find you by username for personal messages. You can change it once every 30 days.</p>
          <label class="field-label" for="bioInput" style="margin-top:12px">About you</label>
          <div class="setting-input-row"><input id="bioInput" maxlength="280" placeholder="A short line about you" /><button id="saveBioButton" class="button-primary small-button">Save</button></div>
          <input type="file" id="avatarInput" accept="image/jpeg,image/png,image/webp" hidden />
          <button class="button-secondary full-width" id="changeAvatarButton" type="button" style="margin-top:10px">Change profile photo</button>
        </div>
        <div class="settings-card">
          <div class="settings-title">Verification</div>
          <p class="tiny-note" id="verificationSummary" style="margin:0 0 10px">Phone, address and identity checks are optional.</p>
          <div id="verificationList"></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">My Business</div>
          <div class="setting-row">
            <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5-4h-13L4 9Z" /><path d="M5 9v10h14V9" /><path d="M9 19v-5h6v5" /></svg></div>
            <div><strong id="businessSummary">Products, stock, POS, invoices and catalogues</strong><span>Private to you and your business.</span></div>
            <span class="check-mark js-business-state" id="businessState">Private</span>
          </div>
          <button class="button-primary full-width" id="openBusinessButton" type="button" style="margin-top:10px">Open My Business</button>
        </div>
        <div class="settings-card" id="walletCard">
          <div class="settings-title">Wallet</div>
          <div id="walletBalance"><p class="tiny-note">Loading your wallet…</p></div>
          <p class="tiny-note" id="walletMonetizationNote"></p>
          <button class="button-primary full-width" id="activateMonetizationButton" type="button">Activate monetization — 50 coins</button>
          <div class="settings-title" style="margin-top:16px">Buy coins</div>
          <div id="buyCoinsPanel"><p class="tiny-note">Loading…</p></div>
          <div class="settings-title" style="margin-top:16px">Coin purchases</div>
          <div id="depositHistory"><p class="tiny-note">No coin purchases declared yet.</p></div>
          <div class="settings-title" style="margin-top:16px">Invite neighbours</div>
          <div class="setting-input-row">
            <input id="referralLinkInput" readonly placeholder="Your invitation link" />
            <button class="button-secondary small-button" id="copyReferralButton" type="button">Copy</button>
          </div>
          <p class="tiny-note" id="referralStats">No invitations yet.</p>
          <button class="button-secondary full-width" id="shareReferralButton" type="button">Share invitation</button>
          <div class="settings-title" style="margin-top:16px">Transactions</div>
          <div id="walletTransactions"><p class="tiny-note">No wallet activity yet.</p></div>
          <div class="settings-title" style="margin-top:16px">Withdrawals</div>
          <div id="withdrawalHistory"><p class="tiny-note">No withdrawal requests yet.</p></div>
          <button class="button-secondary full-width" id="withdrawButton" type="button" style="margin-top:8px">Cash out</button>
          <p class="tiny-note" id="withdrawalNote">Cash withdrawals are available only to Verified Residents and Verified Businesses. Complete verification to unlock withdrawals.</p>
          <p class="tiny-note">Withdrawals open on the 1st–7th of each month and carry a 25% fee. Purchased coins are not cash-withdrawable. Manual bank transfers are processed within 2–12 hours. Processing times may vary. Withdrawals are only permitted to bank accounts belonging to the verified account holder.</p>
          <p class="tiny-note">Never send money to an account claiming to represent My Street unless the account details match the official payment information displayed inside this app.</p>
        </div>
        <div class="settings-card">
          <div class="settings-title">Notifications</div>
          <div id="notificationList"><p class="tiny-note">Nothing new.</p></div>
          <button class="button-secondary full-width" id="markNotificationsRead" type="button" style="margin-top:8px">Mark all as read</button>
        </div>
        <div class="settings-card">
          <div class="settings-title">My communities</div>
          <div id="membershipList"></div>
          <button class="button-secondary full-width" id="findCommunityButton" type="button">Find or request a community</button>
        </div>
        <div class="settings-card">
          <div class="settings-title">Communities I follow</div>
          <div id="followList"><p class="tiny-note">You are not following other communities.</p></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Neighbours nearby</div>
          <div id="nearbyList"><p class="tiny-note">Neighbours who opt in to nearby discovery appear here. Exact locations are never shown.</p></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Businesses I follow</div>
          <div id="followedBusinessList"><p class="tiny-note">Follow a business from its catalogue to see its owner's posts.</p></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Saved posts</div>
          <div id="savedList"></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Blocked accounts</div>
          <div id="blockedList"><p class="tiny-note">No blocked accounts.</p></div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Privacy</div>
          <div class="setting-row">
            <div class="setting-icon blue"><svg viewBox="0 0 24 24"><path d="M12 3 4 6v5c0 5 3.4 8.5 8 10 4.6-1.5 8-5 8-10V6z" /><path d="m9 12 2 2 4-4" /></svg></div>
            <div><strong>Your home address stays private</strong><span>Only your community name is shown, never where you live.</span></div><span class="check-mark">✓</span>
          </div>
          <div class="setting-row">
            <div class="setting-icon amber"><svg viewBox="0 0 24 24"><path d="M12 3 2.8 19h18.4L12 3Z" /><path d="M12 9v4m0 3h.01" /></svg></div>
            <div><strong>Community moderation</strong><span>Posts reported by 3 neighbours are hidden for review.</span></div><span class="check-mark">✓</span>
          </div>
          <div class="setting-row">
            <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-7.5A7.5 7.5 0 0 1 10.5 6h2A7.5 7.5 0 0 1 20 13.5z" /></svg></div>
            <div><strong>Allow personal messages</strong><span>Only people who share a community can message you.</span></div>
            <input type="checkbox" id="toggleAllowDm" aria-label="Allow personal messages" />
          </div>
          <div class="setting-row">
            <div class="setting-icon blue"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg></div>
            <div><strong>Nearby discovery</strong><span>Opt in to see nearby places and communities. Off by default.</span></div>
            <input type="checkbox" id="toggleNearby" aria-label="Nearby discovery" />
          </div>
          <div class="setting-row">
            <div class="setting-icon amber"><svg viewBox="0 0 24 24"><path d="M7 3h3l2 5-2 1.5a11 11 0 0 0 4.5 4.5L16 12l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 4 6a2 2 0 0 1 2-2Z" /></svg></div>
            <div><strong>Show my phone on my profile</strong><span>Only possible after phone verification. Off by default.</span></div>
            <input type="checkbox" id="togglePhonePublic" aria-label="Show my phone number" />
          </div>
        </div>
        <div class="settings-card">
          <div class="settings-title">Security</div>
          <div class="setting-row">
            <div class="setting-icon blue"><svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg></div>
            <div><strong>Sign out of all devices</strong><span>Use this if someone else may have access to your account.</span></div>
            <button class="connect-button" id="signOutAllButton" type="button">Sign out</button>
          </div>
        </div>
        <div class="settings-card hidden" id="accountStanding">
          <div class="settings-title">Account standing</div>
          <div id="accountStandingBody"></div>
        </div>
        <div class="settings-card hidden" id="adminCard">
          <div class="settings-title">Administration</div>
          <div class="setting-row">
            <div class="setting-icon amber"><svg viewBox="0 0 24 24"><path d="M12 3 4 6v5c0 5 3.4 8.5 8 10 4.6-1.5 8-5 8-10V6z" /><path d="m9 12 2 2 4-4" /></svg></div>
            <div><strong>Control centre</strong><span>Users, streets, content, verification and reports.</span></div>
            <button class="connect-button" id="openAdminButton" type="button">Open</button>
          </div>
        </div>
        <div class="settings-card about-card"><span class="eyebrow">MY STREET · ETEMBE STREET</span>
          <p>One street, one people. Your street has its own internet.</p>
          <p>Help and safety: ask a moderator, report content from any post or chat, and never share your home address or passwords.</p>
          <p class="creator-credit"><strong>Created by DAN PETER ETEMBE</strong><br />Support: <a href="mailto:etembe247@gmail.com">email: etembe247@gmail.com</a><br /><a href="tel:+2348088461525">phone: +2348088461525</a></p>
        </div>
        <button class="button-secondary full-width" id="signOutButton" type="button">Sign out</button>
      </section>
    </main>

    <section class="chat-screen hidden" id="chatScreen" aria-label="Conversation">
      <header class="chat-header"><button class="back-button" id="closeChatButton" aria-label="Back to chats">‹</button><div class="chat-head-avatar" id="chatHeadAvatar">···</div><div class="chat-heading"><strong id="chatTitle">Chat</strong><span id="chatSubtitle"></span></div><button class="chat-call hidden" id="callAudioButton" type="button" aria-label="Start an audio call"><svg viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2z" /></svg></button><button class="chat-call hidden" id="callVideoButton" type="button" aria-label="Start a video call"><svg viewBox="0 0 24 24"><rect x="2" y="6" width="13" height="12" rx="2" /><path d="m15 11 5-3v8l-5-3" /></svg></button><button class="chat-menu" id="chatMenuButton" aria-label="Conversation options">⋯</button></header>
      <div class="chat-message-search"><input id="messageSearch" type="search" placeholder="Search this conversation" aria-label="Search this conversation" /></div>
      <div class="chat-messages" id="chatMessages"></div>
      <div class="attach-preview hidden" id="replyPreview"><span id="replyPreviewText"></span><button id="cancelReplyButton" aria-label="Cancel reply">×</button></div>
      <form class="chat-composer" id="messageForm"><input type="file" id="chatImageInput" accept="image/jpeg,image/png,image/webp,image/gif" hidden /><button class="attach-button" id="attachImageButton" type="button" aria-label="Send an image"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m4 17 5-4 4 3 3-2 5 4" /></svg></button><button class="attach-button" id="voiceButton" type="button" aria-label="Record a voice message"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button><div class="composer-field"><textarea id="messageInput" maxlength="4000" rows="1" placeholder="Write a message…" aria-label="Write a message"></textarea></div><button class="send-button" type="submit" aria-label="Send message"><svg viewBox="0 0 24 24"><path d="m4 4 17 8-17 8 3-8-3-8Z" /><path d="M7 12h14" /></svg></button></form>
    </section>

    <section class="workspace-screen hidden" id="businessScreen" aria-label="My business">
      <header class="workspace-header">
        <button class="back-button" id="businessClose" aria-label="Back to profile">‹</button>
        <div class="workspace-heading"><strong id="businessTitle">My Business</strong><span id="businessSubtitle">Your private shop workspace</span></div>
      </header>
      <div class="workspace-tabs" id="businessTabs"></div>
      <div class="workspace-body" id="businessBody"></div>
    </section>

    <section class="workspace-screen hidden" id="communityScreen" aria-label="Community desk">
      <header class="workspace-header">
        <button class="back-button" id="communityClose" aria-label="Back to home">‹</button>
        <div class="workspace-heading"><strong id="communityTitle">Community desk</strong><span id="communitySubtitle">Notices, reports, polls and opportunities</span></div>
      </header>
      <div class="workspace-tabs" id="communityTabs"></div>
      <div class="workspace-body" id="communityBody"></div>
    </section>

    <section class="workspace-screen hidden" id="groupsScreen" aria-label="Groups">
      <header class="workspace-header">
        <button class="back-button" id="groupsClose" aria-label="Back to home">‹</button>
        <div class="workspace-heading"><strong>Groups</strong><span>Follow any place in Nigeria</span></div>
      </header>
      <div class="workspace-tabs" id="groupsTabs"></div>
      <div class="workspace-body" id="groupsBody"></div>
    </section>

    <section class="workspace-screen hidden" id="adminScreen" aria-label="Moderation">
      <header class="workspace-header">
        <button class="back-button" id="adminClose" aria-label="Back to profile">‹</button>
        <div class="workspace-heading"><strong>Moderation</strong><span>Reports, verification and audit</span></div>
      </header>
      <div class="workspace-tabs" id="adminTabs"></div>
      <div class="workspace-body" id="adminBody"></div>
    </section>

    <section class="workspace-screen hidden" id="catalogueScreen" aria-label="Business catalogue">
      <header class="workspace-header">
        <button class="back-button" id="catalogueClose" aria-label="Close catalogue">‹</button>
        <div class="workspace-heading"><strong id="catalogueTitle">Catalogue</strong><span id="catalogueSubtitle">Public catalogue</span></div>
      </header>
      <div class="workspace-body" id="catalogueBody"></div>
    </section>

    <section class="workspace-screen hidden" id="shareScreen" aria-label="Shared document">
      <header class="workspace-header">
        <button class="back-button" id="shareClose" aria-label="Close document">‹</button>
        <div class="workspace-heading"><strong id="shareTitle">Document</strong><span id="shareSubtitle">Shared privately</span></div>
      </header>
      <div class="workspace-body" id="shareBody"></div>
    </section>

    <nav class="bottom-nav" aria-label="Main navigation"><button class="nav-item active" data-tab="home"><span class="nav-icon"><svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7" /><path d="M5 10v10h5v-6h4v6h5V10" /></svg></span><span>Home</span></button><button class="nav-item" data-tab="map"><span class="nav-icon"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg></span><span>Map</span></button><button class="nav-item" data-tab="chat"><span class="nav-icon"><svg viewBox="0 0 24 24">
            <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-7.5A7.5 7.5 0 0 1 10.5 6h2A7.5 7.5 0 0 1 20 13.5z" />
            <path d="M8 12h8m-8 3h5" />
          </svg></span><span>Chat</span><span class="unread-badge nav-unread hidden" id="chatUnread">0</span></button><button class="nav-item" data-tab="profile"><span class="nav-icon"><svg viewBox="0 0 24 24">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0" />
          </svg></span><span>Profile</span></button></nav>

    <div class="modal-backdrop hidden" id="modalBackdrop">
      <div class="modal-card" id="modalCard" role="dialog" aria-modal="true"></div>
    </div>
    <div class="toast" id="toast" role="status"></div>
  </div>
`,o=n();function s(){return(0,i.useEffect)(()=>{r(()=>import(`./street-CISizMaj.js`).then(e=>e.start()),__vite__mapDeps([0,1,2,3,4,5,6,7,8,9]))},[]),(0,o.jsx)(`div`,{style:{display:`contents`},dangerouslySetInnerHTML:{__html:a}})}export{s as component};