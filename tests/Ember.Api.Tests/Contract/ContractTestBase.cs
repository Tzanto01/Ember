namespace Ember.Api.Tests.Contract;

/// <summary>
/// One area of the API against a fresh database. A scenario calls the endpoints through <see cref="Rec"/> and ends with
/// <see cref="Verify"/>, which compares the recorded exchanges with <c>responses/{area}.json</c>.
/// </summary>
public abstract class ContractTestBase(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private readonly Exchanges _exchanges = new();

    /// <summary>A UUIDv7 no habit, routine or mood has.</summary>
    protected const string Missing = "0192f3c4-5b6a-7c8d-9e0f-1a2b3c4d5e6f";

    /// <summary>Awaits <paramref name="call"/>, records it as exchange <paramref name="name"/> of the endpoint <paramref name="route"/> and returns the response.</summary>
    protected Task<HttpResponseMessage> Rec(string name, string route, Task<HttpResponseMessage> call) => _exchanges.Record(name, route, call);

    protected void Verify() => _exchanges.Verify($"responses/{ContractAreaAttribute.Of(GetType())}.json");
}

/// <summary>The area a contract test class records: its exchanges live in <c>responses/{area}.json</c>.</summary>
[AttributeUsage(AttributeTargets.Class)]
public sealed class ContractAreaAttribute(string area) : Attribute
{
    public string Area { get; } = area;

    public static string Of(Type type) => ((ContractAreaAttribute)GetCustomAttribute(type, typeof(ContractAreaAttribute))!).Area;
}
