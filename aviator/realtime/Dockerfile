FROM erlang:27-alpine
RUN adduser -S -D -H aviator
WORKDIR /srv
COPY rebar.config rebar.lock ./
RUN rebar3 get-deps
COPY src ./src
RUN rebar3 compile
USER aviator
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
# No node name, so Erlang's distribution port stays closed.
CMD ["sh", "-c", "exec erl -noinput -pa _build/default/lib/*/ebin -eval 'case application:ensure_all_started(aviator_realtime) of {ok, _} -> ok; E -> io:format(\"~p~n\", [E]), halt(1) end.'"]
