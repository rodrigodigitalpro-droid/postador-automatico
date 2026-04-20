"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

interface TooltipContextValue {
  open: boolean
  setOpen: (v: boolean) => void
}

const TooltipContext = React.createContext<TooltipContextValue>({ open: false, setOpen: () => {} })

function TooltipProvider({ children, delayDuration: _d = 400 }: { children: React.ReactNode; delayDuration?: number }) {
  return <>{children}</>
}

function Tooltip({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  return (
    <TooltipContext.Provider value={{ open, setOpen }}>
      <span className="relative inline-block">{children}</span>
    </TooltipContext.Provider>
  )
}

function TooltipTrigger({ children, asChild: _asChild }: { children: React.ReactNode; asChild?: boolean }) {
  const { setOpen } = React.useContext(TooltipContext)
  return (
    <span
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className="inline-block"
    >
      {children}
    </span>
  )
}

function TooltipContent({ children, className, side: _side = "top", ...props }: { children: React.ReactNode; className?: string; side?: "top" | "bottom" | "left" | "right" }) {
  const { open } = React.useContext(TooltipContext)
  if (!open) return null
  return (
    <span
      role="tooltip"
      className={cn(
        "absolute bottom-full left-1/2 -translate-x-1/2 mb-1 z-50 max-w-[200px] rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground shadow-md whitespace-normal",
        className
      )}
      {...props}
    >
      {children}
    </span>
  )
}

export { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent }
