using System.Reflection;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace Ember.Api.Hosting;

/// <summary>
/// The OpenAPI document of the API. The build writes it to <c>docs/contracts/openapi.json</c>, and the web app generates its
/// wire types from that file; the API serves no OpenAPI endpoint.
/// </summary>
internal static class EmberOpenApi
{
    /// <summary>
    /// True while the build runs the app only to write the document: the build-time tool maps the endpoints and reads them without
    /// starting the host or serving a request, so it needs no production configuration.
    /// </summary>
    public static bool Generating => Assembly.GetEntryAssembly()?.GetName().Name == "GetDocument.Insider";

    public static IServiceCollection AddEmberOpenApi(this IServiceCollection services)
        => services.AddOpenApi(options =>
        {
            options.AddSchemaTransformer((schema, context, _) =>
            {
                NumbersAsWritten(schema);
                RecordIdsAsWritten(schema, context);
                return Task.CompletedTask;
            });
            options.AddDocumentTransformer(async (document, context, cancellationToken) =>
            {
                UnionsOfDerivedTypes(document);
                await ProblemResponses(document, context, cancellationToken);
            });
        });

    /// <summary>
    /// The web serializer reads numbers from strings too, so the generator types every number as number-or-string with a digits
    /// pattern. The API only writes numbers, and clients send numbers, so the document says so.
    /// </summary>
    private static void NumbersAsWritten(OpenApiSchema schema)
    {
        if (schema.Type is not { } type || !type.HasFlag(JsonSchemaType.String)
            || !(type.HasFlag(JsonSchemaType.Integer) || type.HasFlag(JsonSchemaType.Number)))
            return;

        schema.Type = type & ~JsonSchemaType.String;
        schema.Pattern = null;
    }

    /// <summary>
    /// The generator leaves a type with a custom converter untyped, so the <see cref="LegacyIds"/> converters would hide that a
    /// <see cref="Guid"/> is a UUID string and a record key a string. The document says what they read and write.
    /// </summary>
    private static void RecordIdsAsWritten(OpenApiSchema schema, OpenApiSchemaTransformerContext context)
    {
        var type = context.JsonTypeInfo.Type;
        if (type == typeof(Guid) || type == typeof(Guid?))
        {
            var nullableProperty = type == typeof(Guid?) && context.JsonPropertyInfo is not null;
            schema.Type = JsonSchemaType.String | (nullableProperty ? JsonSchemaType.Null : 0);
            schema.Format = "uuid";
        }
        else if (context.JsonTypeInfo.ElementType == typeof(Guid))
        {
            schema.Items = new OpenApiSchema { Type = JsonSchemaType.String, Format = "uuid" };
        }
        else if (context.JsonPropertyInfo?.CustomConverter is LegacyIds.KeyConverter)
        {
            schema.Type = JsonSchemaType.String | JsonSchemaType.Null;
        }
        else if (context.JsonPropertyInfo?.CustomConverter is LegacyIds.KeyListConverter)
        {
            schema.Type = JsonSchemaType.Array | JsonSchemaType.Null;
            schema.Items = new OpenApiSchema { Type = JsonSchemaType.String };
        }
    }

    /// <summary>
    /// A base type whose derived types have no type discriminator (<c>[JsonDerivedType(typeof(T))]</c>) is written as whichever
    /// derived type it holds, with no <c>$type</c> property. The generator still declares a <c>$type</c> discriminator and copies
    /// each derived type under the base's name (<c>BaseDerived</c>), so the document is rewritten to what goes on the wire: one
    /// of the derived types, each under its own name. The copy replaces a schema already there: the generator leaves a list untyped
    /// where a type holds the same derived type a second time.
    /// </summary>
    private static void UnionsOfDerivedTypes(OpenApiDocument document)
    {
        if (document.Components?.Schemas is not { } schemas) return;

        foreach (var (baseId, schema) in schemas.ToList())
        {
            if (schema is not OpenApiSchema { Discriminator: { PropertyName: "$type", Mapping: null or { Count: 0 } }, AnyOf: { } members } union)
                continue;

            union.Discriminator = null;
            union.Type = null;
            union.AnyOf = members.Select(member =>
            {
                if (member is not OpenApiSchemaReference { Reference.Id: { } copyId } || !copyId.StartsWith(baseId, StringComparison.Ordinal)
                    || !schemas.TryGetValue(copyId, out var copy) || copy is not OpenApiSchema derived)
                    return member;

                var id = copyId[baseId.Length..];
                schemas.Remove(copyId);
                derived.Type = JsonSchemaType.Object;
                schemas[id] = derived;
                return (IOpenApiSchema)new OpenApiSchemaReference(id, document);
            }).ToList();
        }
    }

    /// <summary>
    /// Every failed request answers with a problem body (<see cref="Problems"/>), so each operation gets it as its default response:
    /// <see cref="HttpValidationProblemDetails"/>, whose <c>type</c> is one of the <c>ProblemType</c> codes or, for a status the
    /// contract has no code for, the framework's default.
    /// </summary>
    private static async Task ProblemResponses(OpenApiDocument document, OpenApiDocumentTransformerContext context,
        CancellationToken cancellationToken)
    {
        document.AddComponent("ProblemType", new OpenApiSchema
        {
            Type = JsonSchemaType.String,
            Enum = Problems.Codes.Order(StringComparer.Ordinal).Select(code => (JsonNode)code).ToList(),
        });
        const string problemId = nameof(HttpValidationProblemDetails);
        if (document.Components?.Schemas?.ContainsKey(problemId) != true)
            document.AddComponent(problemId, await context.GetOrCreateSchemaAsync(typeof(HttpValidationProblemDetails), null, cancellationToken));

        var operations = (document.Paths ?? []).Values.SelectMany(path => path.Operations?.Values ?? Enumerable.Empty<OpenApiOperation>());
        foreach (var operation in operations)
        {
            operation.Responses ??= [];
            operation.Responses["default"] = new OpenApiResponse
            {
                Description = "A problem",
                Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/problem+json"] = new() { Schema = new OpenApiSchemaReference(problemId, document) },
                },
            };
        }
    }
}
