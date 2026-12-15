#include "KTGameMode.h"

#include "EngineUtils.h"
#include "KTSimActor.h"

AKTGameMode::AKTGameMode() { DefaultPawnClass = nullptr; }

void AKTGameMode::StartPlay()
{
	Super::StartPlay();
	// Use a session actor placed in the level (to set the track, kart and meshes there), or make one.
	for (TActorIterator<AKTSimActor> It(GetWorld()); It; ++It) return;
	GetWorld()->SpawnActor<AKTSimActor>();
}
