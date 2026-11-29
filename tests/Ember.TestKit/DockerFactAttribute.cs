using DotNet.Testcontainers.Configurations;
using Xunit;

namespace Ember.TestKit;

/// <summary>
/// Fact that needs Docker: skipped locally when Docker is unreachable, but never skipped when <c>CI=true</c>,
/// so a CI runner without Docker fails instead of silently passing.
/// </summary>
public sealed class DockerFactAttribute : FactAttribute
{
    /// <summary>Whether Docker-backed tests run in this process.</summary>
    public static readonly bool ShouldRun =
        TestcontainersSettings.OS.DockerEndpointAuthConfig is not null
        || string.Equals(Environment.GetEnvironmentVariable("CI"), "true", StringComparison.OrdinalIgnoreCase);

    internal const string SkipReason = "Docker is not available (set CI=true to force these tests to run).";

    public DockerFactAttribute()
    {
        if (!ShouldRun)
            Skip = SkipReason;
    }
}

/// <summary>Theory that needs Docker, skipped like <see cref="DockerFactAttribute"/>.</summary>
public sealed class DockerTheoryAttribute : TheoryAttribute
{
    public DockerTheoryAttribute()
    {
        if (!DockerFactAttribute.ShouldRun)
            Skip = DockerFactAttribute.SkipReason;
    }
}
