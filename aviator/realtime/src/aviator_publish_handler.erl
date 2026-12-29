%%% POST /publish: send the request body to every connected page.
-module(aviator_publish_handler).
-behaviour(cowboy_handler).
-export([init/2]).

init(Req0, Secret) ->
    Given = cowboy_req:header(<<"x-internal-token">>, Req0, <<>>),
    %% Compared as hashes: equal lengths, constant time.
    case crypto:hash_equals(crypto:hash(sha256, Given), crypto:hash(sha256, Secret)) of
        true ->
            {ok, Body, Req} = cowboy_req:read_body(Req0),
            [Pid ! {frame, Body} || Pid <- pg:get_members(aviator, players)],
            {ok, cowboy_req:reply(204, Req), Secret};
        false ->
            {ok, cowboy_req:reply(403, Req0), Secret}
    end.
