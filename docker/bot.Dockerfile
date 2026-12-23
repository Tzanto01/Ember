# ── Build stage ───────────────────────────────────────────────────────────────
FROM mcr.microsoft.com/dotnet/sdk:10.0.405@sha256:aff8e56307cc2389d1b07d60a2d9512402361d445be6e24630e1edf89ae50bcd AS build
WORKDIR /src
COPY src/Ember.Core/Ember.Core.csproj src/Ember.Core/
COPY src/Ember.Bot/Ember.Bot.csproj src/Ember.Bot/
RUN dotnet restore src/Ember.Bot/Ember.Bot.csproj
COPY src/ src/
# The bot embeds the app's exercises and crisis lines.
COPY web/src/content/ web/src/content/
RUN dotnet publish src/Ember.Bot/Ember.Bot.csproj \
    -c Release \
    --no-restore \
    -o /app/publish

# ── Runtime stage ─────────────────────────────────────────────────────────────
FROM mcr.microsoft.com/dotnet/runtime:10.0.16@sha256:521b9fe16b7ddb58d74c6b8c2a9a5cce1c1b75cfa9a76a51086a88362a10f4d8 AS runtime
WORKDIR /app
COPY --from=build /app/publish .
USER $APP_UID
ENTRYPOINT ["dotnet", "Ember.Bot.dll"]
