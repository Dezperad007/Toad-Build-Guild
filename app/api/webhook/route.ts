import { NextRequest, NextResponse } from "next/server"

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    
    // Handle Farcaster webhook events
    const { event, data } = body
    
    switch (event) {
      case "frame_added":
        // User added the mini app
        console.log("Mini app added by user:", data)
        break
      case "frame_removed":
        // User removed the mini app
        console.log("Mini app removed by user:", data)
        break
      case "notifications_enabled":
        // User enabled notifications
        console.log("Notifications enabled:", data)
        break
      case "notifications_disabled":
        // User disabled notifications
        console.log("Notifications disabled:", data)
        break
      default:
        console.log("Unknown event:", event, data)
    }
    
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Webhook error:", error)
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
}

export async function GET() {
  return NextResponse.json({ status: "Webhook endpoint active" })
}
