using UnrealBuildTool;

// The simulation core shared with the web game: plain C++17 with no engine types, also built
// standalone by tools/parity.mjs to prove it matches the JavaScript step by step.
public class KartCore : ModuleRules
{
	public KartCore(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.NoPCHs;
		bEnableExceptions = true; // MiniJson reports malformed data with exceptions
		CppStandard = CppStandardVersion.Cpp17;
		// Keep floating-point maths in the same order as the JavaScript (no fused multiply-add).
		bUseUnity = false;
		PublicDependencyModuleNames.Add("Core");
	}
}
