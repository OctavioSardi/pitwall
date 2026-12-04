"""Negotiate and stream the F1 SignalR Core hub.

The websocket loop is the only part that touches the network. Frame parsing
and delta merging live in `pitwall.live.signalr` and are covered without a
connection. `F1TV_SUBSCRIPTION_TOKEN` is sent as a Bearer token and as the
websocket `access_token` when it is set. It is never written to disk or logs.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

import httpx

from pitwall.config import Settings
from pitwall.live.signalr import (
    LiveTimingMirror,
    handshake_frame,
    iter_frames,
    negotiate_request_url,
    ping_frame,
    subscribe_frame,
    topics_for,
    websocket_url,
)

USER_AGENT = "BestHTTP"


class NegotiateError(RuntimeError):
    """The SignalR negotiate call did not return a connection token."""


def negotiate(client: httpx.Client, base_url: str, subscription_token: str | None) -> tuple[str, str]:
    """POST negotiate and return the connection token plus the AWSALBCORS cookie.

    livetiming.formula1.com answers OPTIONS with 405. That response must not
    abort the handshake. The sticky cookie is taken from the POST, which is
    the response that actually sets it. A successful OPTIONS cookie is only a
    hint to send along with the POST.
    """
    url = negotiate_request_url(base_url)
    headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "gzip, identity"}
    if subscription_token:
        headers["Authorization"] = f"Bearer {subscription_token}"
    cookie = ""
    options = client.options(url, headers=headers)
    if options.is_success:
        cookie = options.cookies.get("AWSALBCORS", "")
    post_headers = dict(headers)
    if cookie:
        post_headers["Cookie"] = f"AWSALBCORS={cookie}"
    response = client.post(url, headers=post_headers)
    response.raise_for_status()
    cookie = response.cookies.get("AWSALBCORS", "") or cookie
    if not cookie:
        raise NegotiateError("SignalR negotiate did not return an AWSALBCORS sticky cookie")
    body = response.json()
    connection = body.get("connectionToken") or body.get("connectionId")
    if not connection:
        raise NegotiateError("SignalR negotiate did not return a connection token")
    return str(connection), cookie


def stream_signalr(
    settings: Settings,
    handler: Callable[[list[dict[str, Any]]], None],
    *,
    subscription_token: str | None = None,
) -> None:
    """Blocking stream. `handler` receives canonical Pitwall messages."""
    token = subscription_token if subscription_token is not None else settings.f1tv_subscription_token
    with httpx.Client(timeout=30) as client:
        connection_token, cookie = negotiate(client, settings.signalr_base_url, token)
    asyncio.run(_stream(settings.signalr_base_url, connection_token, cookie, token, handler))


async def _stream(
    base_url: str,
    connection_token: str,
    cookie: str,
    subscription_token: str | None,
    handler: Callable[[list[dict[str, Any]]], None],
) -> None:
    from websockets.asyncio.client import connect

    url = websocket_url(base_url, connection_token, subscription_token)
    headers = {"User-Agent": USER_AGENT, "Cookie": f"AWSALBCORS={cookie}"}
    if subscription_token:
        headers["Authorization"] = f"Bearer {subscription_token}"
    mirror = LiveTimingMirror()
    buffer = ""
    async with connect(url, additional_headers=headers, open_timeout=20, ping_interval=20) as socket:
        await socket.send(handshake_frame())
        await socket.send(subscribe_frame(topics_for(subscription=bool(subscription_token))))
        async for incoming in socket:
            text = incoming.decode() if isinstance(incoming, bytes) else incoming
            buffer += text
            frames, buffer = iter_frames(buffer)
            outbound: list[dict[str, Any]] = []
            for frame in frames:
                if frame.get("type") == 6:
                    await socket.send(ping_frame())
                    continue
                if frame.get("type") == 7:
                    if outbound:
                        handler(outbound)
                    return
                outbound.extend(mirror.apply(frame))
            if outbound:
                handler(outbound)
