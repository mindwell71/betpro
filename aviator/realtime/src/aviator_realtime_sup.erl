%%% Holds the pg scope that lists every connected socket.
-module(aviator_realtime_sup).
-behaviour(supervisor).
-export([start_link/0, init/1]).

start_link() ->
    supervisor:start_link({local, ?MODULE}, ?MODULE, []).

init([]) ->
    {ok, {#{strategy => one_for_one, intensity => 5, period => 10},
          [#{id => pg, start => {pg, start_link, [aviator]}, type => worker}]}}.
