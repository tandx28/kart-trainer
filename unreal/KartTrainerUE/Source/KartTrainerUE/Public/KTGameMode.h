#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "KTGameMode.generated.h"

// Spawns a Kart Trainer session (AKTSimActor) into whatever level is open.
UCLASS()
class KARTTRAINERUE_API AKTGameMode : public AGameModeBase
{
	GENERATED_BODY()
public:
	AKTGameMode();
	virtual void StartPlay() override;
};
