%%% One connected game page. Publish-only: anything a browser sends is dropped,
%%% so no player can fake a round or a cash-out for others.
-module(aviator_ws_handler).
-behaviour(cowboy_websocket).
-export([init/2, websocket_init/1, websocket_handle/2, websocket_info/2]).

init(Req, State) ->
    {cowboy_websocket, Req, State, #{idle_timeout => 60000, max_frame_size => 1024}}.

websocket_init(State) ->
    ok = pg:join(aviator, players, self()),
    {[], State}.

websocket_handle(_Frame, State) ->
    {[], State}.

websocket_info({frame, Body}, State) ->
    {[{text, Body}], State};
websocket_info(_Info, State) ->
    {[], State}.
