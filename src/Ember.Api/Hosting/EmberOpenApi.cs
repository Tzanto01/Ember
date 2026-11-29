using System.Reflection;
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
        => services.AddOpenApi(options => options.AddSchemaTransformer((schema, _, _) =>
        {
            NumbersAsWritten(schema);
            return Task.CompletedTask;
        }));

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
}
