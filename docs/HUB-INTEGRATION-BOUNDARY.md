# Future Intelligence Hub administration boundary (Issue 5)

This is a design seam only, not an implementation in Hub or a deployment grant.

Agent Bridge remains independent of medical applications. A future owner-only Hub administration page can show project/task/agent state, exact grants, reviewed results, history and measured/unknown expenses through a narrowly scoped adapter. The medical application's patient interface must never expose the Bridge owner token, private memory or control endpoint.

Authentication and authorization must be checked server-side for the owner, on each read and mutation; a hidden menu is insufficient. Bind requests to one registered project and principal. Approvals remain bound to a version/hash/profile/expiry/budget and protected against CSRF/replay. The public GitHub channel cannot supply these permissions.

Commercial Hub billing, users and provider credentials stay separate from the owner's personal subscriptions, native chats, Agent Bridge credentials and project stores. The future adapter must not silently run the owner's agents or debit a clinical user for personal coordination. No shared credential table or unrestricted cross-project memory query.

A localhost-only process is not reachable from a cloud-hosted Hub by itself. Future remote access needs an explicitly approved authenticated transport and threat model; no public tunnel or Relay is included here. Direct native Dot embedding and durable injection into sleeping native chats remain unverified. Current integration surface is local owner RPC plus scoped stdio MCP. This release modifies neither Hub nor medical repositories.
