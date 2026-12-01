# Business failures at a transport boundary

Expose failures in terms the caller can act on. A cancellation rule might return `CancellationWindowClosed` with the deadline. The same outcome can serve several entry points:

| Caller | Handling |
| --- | --- |
| HTTP adapter | Map to the API's documented status and stable error code, for example HTTP 409 and `cancellation_window_closed` for a conflict with current order state. |
| CLI | Explain the deadline and set a failing exit status. |
| Queue consumer | Record the business rejection as terminal when retries cannot change the outcome. |

Use the language's normal error or result type. Keep HTTP status codes and framework exceptions in the transport adapter. Distinguish an expected rejection from an unavailable dependency so callers can make an informed retry decision. Expose only details allowed by the public contract.
