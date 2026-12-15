using UnrealBuildTool;

public class KartTrainerUEEditorTarget : TargetRules
{
	public KartTrainerUEEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.AddRange(new string[] { "KartCore", "KartTrainerUE" });
	}
}
