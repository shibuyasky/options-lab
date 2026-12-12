# Robinhood quotes on Preview and production

Options Lab uses a desktop client for [Robinhood Trading MCP](https://robinhood.com/us/en/support/articles/agentic-trading-overview/). Robinhood lists localhost as supported. Registering a custom Vercel redirect did not establish authorization on this project. The connector accepts only the registered Preview and production Options Lab origins and returns to whichever one started the connection.

Run `npm run quotes:local` on the Windows machine used to open Preview, with Node 22.18 or newer and the project dependencies installed. The connector listens on IPv4 loopback only. Keep it running while using quotes. Restarting it clears the connection. It installs no background startup task.

1. Sign in at the [registered Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/?wheel=robinhood&symbol=NVDA).
2. Select **Connect Robinhood quotes** and allow local network access for this origin if prompted. Review Robinhood's requested permissions before authorizing. The grant can include trading. The connector only reads equity quotes, chains, instruments and option quotes.
3. Return in the same tab. The connector checks an NVDA quote before returning to the Wheel scanner. Choose **Scan a holding** for synced account positions and basis. The visible active chain refreshes every minute. Closed sessions show historical comparisons when timestamps are close enough to the last regular close.

The local process holds the token in memory for at most eight hours. The Preview browser uses an opaque, session-specific binding from the authenticated API. It never sends the Robinhood token or authorization code to Vercel. Sign out, choose **Disconnect quotes**, or stop the process to end local access. Removing the grant at Robinhood is separate. A different PC, a new session, or a stopped connector requires reconnection. This feature does not power the public ticker tape or server-side analytics.

If Robinhood ends at its own OAuth error page, no code has reached the local client. Never share the full redirect URL, code, token, or browser cookies. Check whether the provider accepts the desktop callback before retrying. Do not substitute another application's client ID or redirect.

## Diagnostics

The connector appends stage events to `%LOCALAPPDATA%\OptionsLab\local-quotes.log`: connection requested, callback received or rejected (with a category), the provider's OAuth error code, token exchange, tool initialization and per-chain counts. It never writes codes, tokens, cookies, state values or URLs. A provider `access_denied` is reported separately from other consent failures. The consent window is ten minutes.

One connection is held at a time. Starting a connection from the other Options Lab site replaces any pending one, and completing it replaces the active one.
