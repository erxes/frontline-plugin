# WhatsApp Cloud API

Frontline uses Meta Embedded Signup and Graph API v25.0. Each WhatsApp Business Account (WABA) belongs to one workspace in this installation. A workspace can connect several numbers. Facebook Messenger and Instagram keep using core’s Facebook connection.

## Configure Meta and Frontline

1. Enable WhatsApp and Facebook Login for Business for the Meta app. Create a WhatsApp Embedded Signup configuration that issues a business integration system user token. Request `whatsapp_business_management` and `whatsapp_business_messaging`. Grant the app the required access for the businesses it serves. Copy the configuration ID from **Facebook Login for Business → Configurations**. The app ID, WABA ID and phone number ID each identify a different resource.
2. In **Facebook Login for Business → Settings**, set **Log in with the JavaScript SDK** to **Yes**. Add the HTTPS signup origin to **Allowed Domains for the JavaScript SDK** and save. Use the origin only, such as `https://signup.example.com`. This switch resolves Meta’s “JSSDK option is not toggled” error. Allowing a localhost OAuth redirect alone leaves SDK login disabled.
3. Use the same HTTPS origin in Meta’s OAuth settings. Frontline uses `CORE_UI_URL` when it runs on HTTPS. Set `WHATSAPP_SIGNUP_ORIGIN` to use a separate HTTPS origin for WhatsApp. Allow the browser to load `https://connect.facebook.net/en_US/sdk.js` and open Meta’s signup popup.
4. Set the following variables on every Frontline API replica. Keep secret values in the deployment’s secret store. Restart Frontline.

| Variable                             | Value                                                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `WHATSAPP_APP_ID`                    | Meta app ID                                                                                                    |
| `WHATSAPP_APP_SECRET`                | App secret used for code exchange and webhook authentication                                                   |
| `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID` | Embedded Signup configuration ID from the same app                                                             |
| `WHATSAPP_VERIFY_TOKEN`              | A private random string shared with Meta for webhook verification                                              |
| `SECRETS_KEY`                        | Existing Frontline encryption key, 32 bytes encoded as base64. Keep the same key across replicas and upgrades. |
| `PUBLIC_URL`                         | Public HTTPS base URL for the Frontline API                                                                    |

Keep the normal `DATA_URL`, `CORE_URL`, `PLUGIN_SECRET` and web configuration from [.env.example](.env.example). In the Meta app, set the callback to `${PUBLIC_URL}/api/public/webhooks/whatsapp`, enter the verify token and subscribe to the WABA `messages` field. Forward the original request body and signature header unchanged. Keep query strings and request bodies out of proxy logs.

### One signup address for many organisations

Meta loads its JavaScript SDK only on domains listed one by one, so an installation that gives each organisation its own subdomain runs signup in a popup at one address. Set both variables and add only that address to **Allowed Domains for the JavaScript SDK**.

| Variable                  | Value                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `WHATSAPP_SIGNUP_ORIGIN`  | The signup site, usually the origin of `PUBLIC_URL`, which serves the signup page          |
| `WHATSAPP_SIGNUP_OPENERS` | The erxes addresses it answers, comma separated; `https://*.erxes.example` for all of them |

erxes opens `/ui/whatsapp-signup.html?opener=<its address>`. The API writes the address into the page only when it is on the list, and the page takes the request from that window alone. The code returns through a private port to the member's own tab. List only addresses whose pages you control: whoever receives the code can connect the number.

### Development on localhost

Meta can refuse Facebook login over HTTP even when localhost is an allowed redirect. To keep the current local erxes session, run only signup over HTTPS.

1. Keep `CORE_UI_URL=http://localhost:3500`. Set `WHATSAPP_SIGNUP_ORIGIN` on the API to the trusted HTTPS origin without a trailing slash. Set `PUBLIC_WHATSAPP_LOCAL_ORIGIN=http://localhost:3500` in `ui/.env.development.local`. Restart the API and UI.
2. Serve `/ui/whatsapp-signup.html` on that origin from the UI dev server’s `/whatsapp-signup.html`. Serve its scripts and styles through the same HTTPS origin. Forward the webhook path separately to Frontline. A tunnel that serves only these paths can keep the API’s local `PUBLIC_URL` and use the tunnel origin for Meta’s callback. Update Meta’s allowed domains and callback when the tunnel changes.
3. In local erxes select **Connect → Open secure signup**. If zrok shows a confirmation, check the domain and choose **Visit Share**. Select **Continue with Meta** in the HTTPS window. Allow popups on both origins. Choose the business and number in Meta, then finish the connection in the original tab.

The development window requires its exact loopback opener. It checks the origin and window, accepts one private message port, and detaches the opener before loading Meta. The one-time code and selected IDs return through that port. The local tab calls the authenticated API. The window receives no erxes session or access token. Production builds ignore `PUBLIC_WHATSAPP_LOCAL_ORIGIN`.

## Connect and reply

In **Frontline → Channels → Integrations → WhatsApp Business**, choose **Connect in Integrations**. In the Accounts tab, choose **Connect → Continue with Meta**. Grant access to the WABA, confirm a number, choose a channel you administer and connect. Repeat for additional numbers. A number needs an active channel to receive messages. An integration manager can also connect an account first and use **Add to a channel** later.

If erxes opens on HTTP, select **Open WhatsApp setup over HTTPS** and sign in on that site. Wait for **Continue with Meta** to appear. If the browser blocks the popup, allow popups for this site and select **Open Meta again**. If the SDK fails to load, allow scripts from `connect.facebook.net` and reload. If signup succeeds but messages never arrive, check the app’s `messages` subscription and the number’s channel. Meta verifies the callback URL separately from subscribing to message events.

Only a number that needs registration asks for the business’s six-digit PIN. If the number has no PIN, the business chooses one and keeps it. Frontline passes it to Meta once and never generates or saves it. Closing the draft discards the pending grant. An abandoned grant expires after 15 minutes.

Send a message from a customer phone to check arrival in the channel inbox. Reply with text, a quote, attachments, a location or one to three reply buttons. Each button label accepts 20 characters and the message accepts 1,024. The location uses the message as its name. WhatsApp allows free-form replies for 24 hours after the customer writes. Outside that window select **Template** in the composer, pick a template approved in WhatsApp Manager, fill in its variables and send, or wait for the customer to write again. Frontline sends templates with body variables; templates with media headers, header or link variables, or authentication codes stay in WhatsApp Manager. Internal notes stay private.

| Media                                            | Frontline limit per file |
| ------------------------------------------------ | ------------------------ |
| JPEG, PNG                                        | 5 MiB                    |
| AAC, AMR, MP3, M4A, Ogg audio, MP4 and 3GP video | 16 MiB                   |
| PDF, plain text, Word, Excel and PowerPoint      | 25 MiB                   |

WebP stickers are receive-only. Core’s file policy and Meta’s codec requirements also apply. Downloads require the expected MIME type, bounded size and an HTTPS URL on `lookaside.fbsbx.com`. Frontline saves files through core and uploads replies to Graph using the file bytes. A temporary download failure requests redelivery for up to an hour from the message timestamp. Permanent failures leave a visible explanation with the message.

**Repair** checks the grant, verifies the number, renews the WABA subscription and refreshes the number details. **Reconnect WhatsApp** runs signup for the same WABA and number when access expires or registration is required. **Disconnect** removes local access and routing, clears the stored token and keeps history. Frontline attempts to unsubscribe the app when the last number disconnects. Check Meta if that call fails. Deleting a channel integration is a separate action that also deletes its conversations.

## Numbers of the app's own business

Meta does not let the business that owns the app onboard itself through Embedded Signup. For its
numbers, select **Connect with a system user token** and enter the WhatsApp Business Account ID and a
token of a system user in that business, generated for this app with `whatsapp_business_management`
and `whatsapp_business_messaging`. Frontline refuses personal and Page tokens, and tokens of another
app. Number selection, registration and webhooks then work as after signup.

## API and webhooks

Use a core-issued bearer token. The typed oRPC client and JSON endpoints share the member contract at `/api/openapi/member.json`. All paths below accept POST under `/api/v1/`. The four signup procedures of `integrations.whatsapp` require `frontline.integration.manage`; `templates` and `sendTemplate` require access to the conversation. Attaching to a channel also requires admin access to that channel.

| Path                                                                                           | Input and result                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integrations/whatsapp/config`                                                                 | Send `{}` for the public app ID, configuration ID, Graph version and HTTPS signup origin when configured.                                                                                                                        |
| `integrations/whatsapp/finish`                                                                 | Send `code`, `wabaId` and optional `phoneNumberId` immediately after signup. The server exchanges the code, checks the token, permissions and WABA, and returns a pending `id`, expiry, business details and available `phones`. |
| `integrations/whatsapp/connect`                                                                | Send the pending `id` and `phoneNumberId`. Include `channelId` to attach, `reconnectId` to renew an account, and `pin` only for registration. Returns the account without credentials.                                           |
| `integrations/whatsapp/cancel`                                                                 | Send the pending `id` to discard your signup.                                                                                                                                                                                    |
| `integrations/whatsapp/templates`, `integrations/whatsapp/sendTemplate`                        | Send `conversationId` for the approved templates. Send it with `name`, `language` and `values` by variable to queue one.                                                                                                         |
| `integrations/accounts/list`                                                                   | Send `{"provider":"whatsapp"}` for account details and health. Requires `frontline.integration.view`.                                                                                                                            |
| `integrations/accounts/repair`, `integrations/accounts/remove`                                 | Managers send `{id}` for repair or `{ids}` for disconnect.                                                                                                                                                                       |
| `conversations/messages/list`, `conversations/messages/create`, `conversations/messages/retry` | Inbox members send `conversationId` to read or reply and a failed message’s `id` to retry. Replies take `content` or `html`, core `attachments`, optional `replyToId`, and either `latitude` and `longitude` or `replyButtons`.  |

GET on the public callback compares `hub.verify_token` in constant time and echoes `hub.challenge` for `hub.mode=subscribe`. Refusal returns 403. POST checks `X-Hub-Signature-256` against HMAC-SHA256 of the raw bytes before parsing. A bad signature returns 401 and invalid JSON returns 400. Each entry must match both the routed phone number ID and its WABA. Frontline handles items in order, ignores unknown routes and unsupported events, and returns 200 after processing. A transient failure leaves the other items running and returns 503 so Meta retries the batch.

A message from a click-to-WhatsApp ad carries a [`referral`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/text). Frontline keeps the ad's id, title, text, link, picture and click id (`ctwa_clid`) with the conversation, and gives the title and text to the integration's agent with the customer's first question. `conversations/ads` lists a conversation's ads.

The inbox job sends formatted text in parts of up to 4,096 Unicode code points, followed by files in order. Each accepted part has a provider message ID (`wamid`). Receipts may arrive before the send returns. They advance the reply from sent to delivered to read as all parts reach that state. A failed part marks the reply failed and adds one private note. Retries skip accepted parts unless the reply was edited. If a send loses its response, check the thread before choosing **Send again**. Automatic retries stop when delivery is uncertain.

## V3 to V4

The reference is [erxes PR #9841](https://github.com/erxes/erxes/pull/9841/changes) at `1dcf43e93ea316996008fc847be079e9fe3692d7`. The [provider](api/src/modules/integrations/providers/whatsapp) uses Express, oRPC, Drizzle and core’s plugin SDK. The React remote uses the shared account panel, channel controls, message thread and composer.

| V3                                                       | V4                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MongoDB integration and config documents, GraphQL signup | Server environment, encrypted `frontline_integration_accounts`, channel `frontline_integrations` and member-bound `frontline_whatsapp_signups`. Tokens use Frontline’s authenticated encryption bound to the workspace.                                                                                                                                                                                                                              |
| Shared WABA owner database and tenant callbacks          | Existing `frontline_public_keys` holds `whatsapp-waba:<id>` and `whatsapp:<phoneId>`. Transaction locks serialize claims before registration and subscription. One app callback serves the installation.                                                                                                                                                                                                                                             |
| WhatsApp customer records and derived inbox IDs          | Core finds or creates by phone without renaming a matching customer. `frontline_customer_links` identifies the sender. `frontline_whatsapp_identities` links a number and a business-scoped user ID when Meta supplies both, preserving the original thread when the number is hidden. The inbox enforces one thread per integration and sender and one message per thread and wamid. Provider metadata and original timestamps stay on the message. |
| Redis in-flight markers and message ID arrays            | `frontline_whatsapp_parts` stores each wamid and early receipt. Unique keys cover workspace, account and wamid, and workspace, reply and active part position. Composite foreign keys keep account and message references in the same workspace.                                                                                                                                                                                                     |

## Deployment and rollback

Back up PostgreSQL and the encryption key before deployment. API startup applies [0069](api/drizzle/0069_vengeful_mandrill.sql) and [0070](api/drizzle/0070_motionless_tarot.sql) under Frontline’s migration lock. The migrations extend the provider and delivery checks, add the message key for the foreign key, and create the signup, part and identity tables with text UUIDs and forced tenant row-level security. The daily account check removes expired signups and unmatched receipts older than a day.

For a clean downgrade, stop all Frontline replicas and workers. With 0070 as the latest migration, run `psql "$OWNER_DATABASE_URL" -X -f tools/rollback-whatsapp.sql` as a database owner with BYPASSRLS, then start the previous release. The [rollback](tools/rollback-whatsapp.sql) refuses to drop WhatsApp data or incompatible delivery states.

If data exists, pause sends, disconnect affected numbers and take a fresh backup. Prefer a forward fix. A full rollback requires a consistent predeployment snapshot and reconciliation of later customer and message changes. A database restore cannot undo messages or registrations already accepted by Meta.
