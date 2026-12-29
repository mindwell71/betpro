-module(aviator_health_handler).
-behaviour(cowboy_handler).
-export([init/2]).

init(Req, State) ->
    {ok, cowboy_req:reply(200, #{<<"content-type">> => <<"text/plain">>}, <<"ok">>, Req), State}.
