using UnrealBuildTool;

public class KartTrainerUETarget : TargetRules
{
	public KartTrainerUETarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.AddRange(new string[] { "KartCore", "KartTrainerUE" });
	}
}
