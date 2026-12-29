%%% Starts a Cowboy listener on $PORT (8080):
%%%   /ws       WebSocket: every connected game page
%%%   /publish  internal: the game service POSTs a frame for all of them.
%%%             The gateway does not proxy it, and it needs the shared secret.
%%%   /health
-module(aviator_realtime_app).
-behaviour(application).
-export([start/2, stop/1]).

start(_Type, _Args) ->
    case os:getenv("REALTIME_SECRET", "") of
        Secret when length(Secret) >= 32 -> listen(list_to_binary(Secret));
        _ -> {error, "REALTIME_SECRET must be set (at least 32 characters)"}
    end.

listen(Secret) ->
    %% The supervisor first: the pg scope must exist before anyone connects.
    {ok, Sup} = aviator_realtime_sup:start_link(),
    Dispatch = cowboy_router:compile([{'_', [
        {"/health", aviator_health_handler, []},
        {"/publish", aviator_publish_handler, Secret},
        {"/ws", aviator_ws_handler, []}
    ]}]),
    Port = list_to_integer(os:getenv("PORT", "8080")),
    {ok, _} = cowboy:start_clear(http, #{socket_opts => [{port, Port}], max_connections => infinity},
                                 #{env => #{dispatch => Dispatch}}),
    {ok, Sup}.

stop(_State) ->
    cowboy:stop_listener(http).
