// Runs a Kart Trainer session in Unreal with the shared simulation core (KartCore), so the
// karts drive exactly as in the web game. Builds the circuit from shared track data, shows
// the karts with the Blender-built meshes, reads the player's keyboard / gamepad through the
// same control rules as the web game, and follows the player with a chase camera.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include <memory>
#include "KartCore.h"
#include "KTSimActor.generated.h"

class UProceduralMeshComponent;
class UInstancedStaticMeshComponent;
class UStaticMeshComponent;
class UCameraComponent;
class UStaticMesh;
class UMaterialInterface;

USTRUCT(BlueprintType)
struct FKTKartMeshes
{
	GENERATED_BODY()
	// Imported from Content/Karts/<id>.glb (see unreal/README.md). Leave empty for a placeholder box.
	UPROPERTY(EditAnywhere) TObjectPtr<UStaticMesh> Body = nullptr;
	UPROPERTY(EditAnywhere) TObjectPtr<UStaticMesh> Wheel = nullptr;
};

UCLASS()
class KARTTRAINERUE_API AKTSimActor : public AActor
{
	GENERATED_BODY()

public:
	AKTSimActor();

	// Session set-up (same ids as the web game: medini / sepang / kl, and the kart ids on each
	// track's price list).
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") FString TrackId = TEXT("medini");
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") FString KartId = TEXT("stage2");
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") int32 Opponents = 5;
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") FString AITier = TEXT("pro");
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") int32 Laps = 5;
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") bool bDRS = true;
	UPROPERTY(EditAnywhere, Category = "Kart Trainer") bool bDamage = false;

	// Kart meshes by kart id. Rotation offset fixes the axis convention of the import, if needed.
	UPROPERTY(EditAnywhere, Category = "Kart Trainer|Art") TMap<FString, FKTKartMeshes> KartMeshes;
	UPROPERTY(EditAnywhere, Category = "Kart Trainer|Art") FRotator MeshRotationOffset = FRotator::ZeroRotator;
	UPROPERTY(EditAnywhere, Category = "Kart Trainer|Art") TObjectPtr<UMaterialInterface> TrackMaterial = nullptr;

	UFUNCTION(BlueprintCallable, Category = "Kart Trainer") void StartSession();
	UFUNCTION(BlueprintPure, Category = "Kart Trainer") float GetPlayerSpeedKmh() const;
	UFUNCTION(BlueprintPure, Category = "Kart Trainer") int32 GetPlayerLap() const;
	UFUNCTION(BlueprintPure, Category = "Kart Trainer") float GetPlayerLastLap() const;

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

private:
	// 1 sim metre = 100 Unreal units. Sim (x, z) map to Unreal (X, Y); heading h is yaw.
	static FVector ToUE(double X, double Z, double Up = 0) { return FVector(X * 100.0, Z * 100.0, Up * 100.0); }

	void BuildCircuit();
	void SpawnKartVisuals();
	void UpdateVisuals(double Alpha);
	void ReadPlayerInput(double Dt);

	std::unique_ptr<kt::SharedData> Data;
	std::unique_ptr<kt::World> World;
	kt::PlayerControls Controls;
	kt::Kart* Player = nullptr;
	double Acc = 0, LightsT = 0;

	UPROPERTY() TObjectPtr<UProceduralMeshComponent> Road;
	UPROPERTY() TObjectPtr<UInstancedStaticMeshComponent> Tyres;
	UPROPERTY() TObjectPtr<UCameraComponent> Camera;
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> KartBodies;
	FVector CamPos = FVector::ZeroVector;
};
