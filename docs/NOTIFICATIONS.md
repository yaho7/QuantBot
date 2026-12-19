# Bot notifications

QuantBot uses [tx7do/go-utils/notify v0.0.7](https://github.com/tx7do/go-utils/tree/notify/v0.0.7/notify) for outbound bot message formats and webhook signatures. It can run in the Go service process.

| Channel | Credentials |
| --- | --- |
| Telegram Bot | BotFather token and numeric Chat ID or `@channel` |
| Feishu / Lark | Custom group bot HTTPS webhook URL and its signing secret when signature verification is enabled |
| WeCom | Enterprise WeChat group bot HTTPS webhook URL |
| DingTalk | Custom bot HTTPS webhook URL and its signing secret when signature verification is enabled |

The QuantBot adapter validates the supported official HTTPS endpoints, disables redirects, and verifies platform acknowledgement bodies before recording a successful send. An HTTP 200 response can still carry a platform error. Known throttling responses return a retryable result and preserve a provided retry delay. Errors outwardly expose a stable code without credentials or arbitrary upstream response text.

All four integrations are outbound delivery. Feishu and WeCom use group webhook bots. Telegram interactive controls require a separate update receiver and the shared QuantBot command policy.

The library's MIT notice is distributed in [tx7do-go-utils-notify.txt](licenses/tx7do-go-utils-notify.txt).

## Configuration and delivery

Open **Administration → Notifications** to add and test a channel. A channel has a name, provider, enabled state, an event list and write-only credentials. Select any combination of `alert`, `risk`, `fill` and `command`. To set up Telegram, create a bot with BotFather, start a private chat with it or add it to the destination group or channel, then enter its token and the destination's chat ID in QuantBot. For group webhooks, create a custom bot in the destination group and enter its webhook URL and signing secret, if applicable. Use **Test delivery** and check the delivery history before relying on a channel.

The authenticated `/api/admin/notifications` API provides the same configuration. Telegram credentials use `token` and `chatId`. Group bot credentials use `webhook` and optional `secret`.

Use `PUT /api/admin/notifications/{id}` to update a channel. Omitting credentials keeps the existing destination. Changing credentials stops pending sends to that channel so queued messages cannot follow the new destination. `POST /api/admin/notifications/{id}/test` queues a fixed test message, even for a disabled channel. Check `GET /api/admin/notifications/{id}/deliveries` for delivery status, attempt count and errors. Delete a channel with `DELETE /api/admin/notifications/{id}`.

QuantBot encrypts bot credentials with AES-GCM. Durable alert, risk, fill and terminal command events enqueue notifications in the control database transaction. Fill messages contain a symbol and avoid account details. Delivery runs in the background and uses bounded automatic retries for transient failures. If a process crashes after an external service accepts a message and before QuantBot saves the receipt, the notification may be delivered again. Notification retries have no effect on trading commands.

## Trading monitor

The current publisher is checked every ten seconds against the 45-second presence window. The monitor also consumes rejected or unknown order events, mismatched or consistent reconciliations, and explicit incident events. Use incident status open or resolved with matching identifiers and a [supported code](../internal/control/trading.json) for feed freshness, broker failures, sync problems, local risk, credential expiry, reporting failures or strategy errors. Raw connection metrics alone do not generate all of these warnings.

Condition changes and recovery enter the alert feed. Repeated observations of an unchanged open condition are throttled for five minutes. Late observations cannot overwrite a newer state. A first incremental fill can queue a fill notification. Fee revisions do not repeat it. Expired commands use the command channel. Trading alerts use fixed status text without free-form strategy messages. Names and instrument IDs can still appear in outbound notifications, so use nonsecret labels. Delivery cannot run a control.
