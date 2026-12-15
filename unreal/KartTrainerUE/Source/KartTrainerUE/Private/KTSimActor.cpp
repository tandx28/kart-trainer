#include "KTSimActor.h"

#include <algorithm>

#include "Camera/CameraComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "GameFramework/PlayerController.h"
#include "InputCoreTypes.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/Paths.h"
#include "ProceduralMeshComponent.h"

AKTSimActor::AKTSimActor()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PrePhysics;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	Road = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("Road"));
	Road->SetupAttachment(RootComponent);
	Tyres = CreateDefaultSubobject<UInstancedStaticMeshComponent>(TEXT("TyreBarriers"));
	Tyres->SetupAttachment(RootComponent);
	Camera = CreateDefaultSubobject<UCameraComponent>(TEXT("ChaseCamera"));
	Camera->SetupAttachment(RootComponent);
	Camera->SetFieldOfView(70.f);
}

void AKTSimActor::BeginPlay()
{
	Super::BeginPlay();
	StartSession();
	if (APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0)) PC->SetViewTarget(this);
}

void AKTSimActor::StartSession()
{
	// Shared data: Content/Shared, copied from the repository's shared/ by tools/sync-unreal.mjs.
	const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::ProjectContentDir() / TEXT("Shared"));
	try
	{
		Data = std::make_unique<kt::SharedData>(kt::SharedData::load(TCHAR_TO_UTF8(*Dir), { TCHAR_TO_UTF8(*TrackId) }));
	}
	catch (const std::exception& E)
	{
		UE_LOG(LogTemp, Error, TEXT("Kart Trainer: cannot load shared data from %s (%hs). Run: node tools/sync-unreal.mjs"), *Dir, E.what());
		return;
	}
	const kt::Track& Track = Data->tracks.at(TCHAR_TO_UTF8(*TrackId));
	std::string Kid = TCHAR_TO_UTF8(*KartId);
	if (std::find(Track.karts.begin(), Track.karts.end(), Kid) == Track.karts.end()) Kid = Track.karts.front(); // same rule as kartFor()
	const kt::KartSpec& Spec = Data->specs.at(Kid);
	kt::WorldOpts O; O.spec = &Spec; O.drs = bDRS; O.damage = bDamage; O.laps = Laps;
	World = std::make_unique<kt::World>(Track, Data->specs, Data->surfaces, O);
	const kt::AITier* Tier = &Data->tiers.at(TCHAR_TO_UTF8(*AITier));
	for (int32 I = 0; I < Opponents; ++I)
	{
		kt::Kart* K = World->addKart(Spec, Tier, (uint32_t)(1000 + I * 37 + FMath::RandRange(0, 999999)));
		World->placeOnGrid(K, I);
	}
	Player = World->addKart(Spec);
	World->placeOnGrid(Player, Opponents);
	World->phase = "grid";
	LightsT = 0;
	Acc = 0;
	BuildCircuit();
	SpawnKartVisuals();
}

void AKTSimActor::BuildCircuit()
{
	const kt::Track& T = World->track;
	// Asphalt ribbon plus grass verges, from the same centreline, normals and width as the web game.
	TArray<FVector> V; TArray<int32> Tri; TArray<FVector> N; TArray<FVector2D> UV; TArray<FLinearColor> C;
	const double Hw = T.halfWidth;
	const double Edges[4] = { -(Hw + 6), -Hw, Hw, Hw + 6 };
	const FLinearColor Cols[4] = { FLinearColor(0.16f, 0.32f, 0.12f), FLinearColor(0.07f, 0.07f, 0.08f), FLinearColor(0.07f, 0.07f, 0.08f), FLinearColor(0.16f, 0.32f, 0.12f) };
	for (int32 I = 0; I <= T.n; ++I)
	{
		const int32 J = I % T.n;
		for (int32 E = 0; E < 4; ++E)
		{
			V.Add(ToUE(T.x[J] + T.nx[J] * Edges[E], T.z[J] + T.nz[J] * Edges[E], E == 0 || E == 3 ? -0.01 : 0));
			N.Add(FVector::UpVector);
			UV.Add(FVector2D(Edges[E] / 4.0, T.s[J] / 4.0));
			C.Add(Cols[E]);
		}
		if (I == T.n) break;
		for (int32 E = 0; E < 3; ++E)
		{
			const int32 A = I * 4 + E, B = A + 4;
			Tri.Append({ A, B, A + 1, A + 1, B, B + 1 });
		}
	}
	Road->CreateMeshSection_LinearColor(0, V, Tri, N, UV, C, TArray<FProcMeshTangent>(), true);
	if (TrackMaterial) Road->SetMaterial(0, TrackMaterial);
	// Tyre barriers: the same stacks the physics collides with.
	if (UStaticMesh* Cyl = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cylinder.Cylinder")))
	{
		Tyres->SetStaticMesh(Cyl);
		Tyres->ClearInstances();
		for (const kt::Stack& S : T.stacks)
			Tyres->AddInstance(FTransform(FRotator::ZeroRotator, ToUE(S.x, S.z, 0.3), FVector(0.58, 0.58, 0.6)));
	}
}

void AKTSimActor::SpawnKartVisuals()
{
	for (UStaticMeshComponent* B : KartBodies) if (B) B->DestroyComponent();
	KartBodies.Reset();
	UStaticMesh* Box = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
	for (const auto& K : World->karts)
	{
		UStaticMeshComponent* M = NewObject<UStaticMeshComponent>(this);
		M->SetupAttachment(RootComponent);
		M->RegisterComponent();
		const FKTKartMeshes* Art = KartMeshes.Find(UTF8_TO_TCHAR(K->spec->id.c_str()));
		if (Art && Art->Body) M->SetStaticMesh(Art->Body);
		else
		{
			// Placeholder: a box the size of the kart's bumper outline (its hitbox in the physics).
			M->SetStaticMesh(Box);
			M->SetRelativeScale3D(FVector((K->rim.front - K->rim.rear), K->rim.halfW * 2, 0.35));
		}
		KartBodies.Add(M);
	}
}

float AKTSimActor::GetPlayerSpeedKmh() const { return Player ? (float)(FMath::Max(0.0, Player->u) * 3.6) : 0.f; }
int32 AKTSimActor::GetPlayerLap() const { return Player ? Player->state.lap : 0; }
float AKTSimActor::GetPlayerLastLap() const { return Player && Player->state.lastLap ? (float)Player->state.lastLap->time : 0.f; }

void AKTSimActor::ReadPlayerInput(double Dt)
{
	APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0);
	if (!PC || !Player) return;
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K); };
	const bool L = Down(EKeys::A) || Down(EKeys::Left), R = Down(EKeys::D) || Down(EKeys::Right);
	const bool U = Down(EKeys::W) || Down(EKeys::Up), B = Down(EKeys::S) || Down(EKeys::Down) || Down(EKeys::SpaceBar);
	const double PadX = PC->GetInputAnalogKeyState(EKeys::Gamepad_LeftX);
	const double RT = PC->GetInputAnalogKeyState(EKeys::Gamepad_RightTriggerAxis), LT = PC->GetInputAnalogKeyState(EKeys::Gamepad_LeftTriggerAxis);
	const bool Drs = Down(EKeys::E) || Down(EKeys::LeftShift) || Down(EKeys::Gamepad_FaceButton_Bottom);
	if (World->phase != "grid" && (Down(EKeys::R) || Down(EKeys::Gamepad_FaceButton_Left))) World->resetKartToTrack(Player);
	Controls.apply(*World, Player, Dt, L, R, U, B, PadX, RT, LT, Drs);
}

void AKTSimActor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!World) return;
	// Standing start: 5 s of lights, then go (as in the web game's race mode).
	LightsT += DeltaSeconds;
	if (World->phase == "grid" && LightsT > 5.5) { World->phase = "running"; World->goTime = World->time; }
	const double Dt = kt::World::PHYS_DT;
	Acc += DeltaSeconds;
	int Steps = 0;
	while (Acc >= Dt && Steps < 60)
	{
		ReadPlayerInput(Dt);
		World->step(Dt);
		Acc -= Dt; ++Steps;
	}
	if (Steps >= 60) Acc = 0;
	World->events.clear();
	UpdateVisuals(Acc / Dt);
}

void AKTSimActor::UpdateVisuals(double Alpha)
{
	for (int32 I = 0; I < KartBodies.Num() && I < (int32)World->karts.size(); ++I)
	{
		const kt::Kart& K = *World->karts[I];
		// Interpolate between the last two physics steps for smooth motion at any frame rate.
		const double X = K.px + (K.x - K.px) * Alpha, Z = K.pz + (K.z - K.pz) * Alpha;
		double Dh = K.h - K.ph; if (Dh > 3.14159) Dh -= 6.28318; else if (Dh < -3.14159) Dh += 6.28318;
		const double H = K.ph + Dh * Alpha;
		KartBodies[I]->SetWorldLocationAndRotation(ToUE(X, Z, 0.17), FRotator(0, FMath::RadiansToDegrees(H), 0) + MeshRotationOffset);
	}
	if (Player)
	{
		const FVector P = ToUE(Player->x, Player->z);
		const FVector Fwd(FMath::Cos(Player->h), FMath::Sin(Player->h), 0);
		const FVector Want = P - Fwd * 420 + FVector(0, 0, 170);
		CamPos = CamPos.IsZero() ? Want : FMath::VInterpTo(CamPos, Want, GetWorld()->GetDeltaSeconds(), 8.f);
		Camera->SetWorldLocation(CamPos);
		Camera->SetWorldRotation((P + Fwd * 300 + FVector(0, 0, 40) - CamPos).Rotation());
	}
}
