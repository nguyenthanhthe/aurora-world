@echo off
title Launch Aurora World UE 5.8 (Visible + MCP Server)
echo Starting Unreal Engine 5.8 with MCP Server enabled...
start "" "C:\Program Files\Epic Games\UE_5.8\Engine\Binaries\Win64\UnrealEditor.exe" "E:\UnrealProjects\AuroraWorldUE5 5.8\AuroraWorldUE5.uproject" -ModelContextProtocolStartServer
