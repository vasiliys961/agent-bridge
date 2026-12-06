use scripting additions
property bridgeCommand : __BRIDGE_COMMAND__

on run argv
 if argv contains "--self-test" then return (do shell script (bridgeCommand & " service-status"))
 try
  set actions to {"Открыть Codex Desktop", "Codex в Terminal · резерв", "Открыть диспетчерскую", "Состояние", "Остановить диспетчерскую", "Перезапустить диспетчерскую", "Добавить существующий проект", "Создать новый проект", "Аварийная остановка задач", "Снять аварийную остановку"}
  set picked to choose from list actions with title "Agent Bridge" with prompt "Чаты — основной интерфейс. Диспетчерская — по необходимости." default items {item 1 of actions}
  if picked is false then return
  set actionName to item 1 of picked
  if actionName is item 1 of actions then
   set projectLines to paragraphs of (do shell script bridgeCommand & " project-menu")
   set projectChoice to choose from list projectLines with prompt "Выберите проект для графического Codex"
   if projectChoice is false then return
   set projectID to text -36 thru -1 of (item 1 of projectChoice)
   do shell script bridgeCommand & " connect-gui --project " & quoted form of projectID
   set desktopCommand to do shell script bridgeCommand & " desktop-command --project " & quoted form of projectID
   do shell script desktopCommand
  else if actionName is item 2 of actions then
   set projectLines to paragraphs of (do shell script bridgeCommand & " project-menu")
   if projectLines is {} or item 1 of projectLines is "" then error "Сначала добавьте проект через меню Agent Bridge."
   set projectChoice to choose from list projectLines with prompt "Выберите проект с независимой памятью и разрешениями"
   if projectChoice is false then return
   set projectID to word -1 of (item 1 of projectChoice)
   -- UUID is the last 36 characters; words split its hyphens.
   set projectID to text -36 thru -1 of (item 1 of projectChoice)
   set levels to choose from list {"medium", "high", "xhigh"} with prompt "Medium — основной. High / Extra High расходуют больше лимита." default items {"medium"}
   if levels is false then return
   set levelName to item 1 of levels
   set why to "Обычная задача: основной исполнитель Medium"
   if levelName is not "medium" then
    set why to text returned of (display dialog "Зачем нужен повышенный уровень? Денежная стоимость подписки Bridge неизвестна." default answer "" buttons {"Отмена", "Продолжить"} default button "Продолжить")
    if why is "" then return
   end if
   set nativeCommand to do shell script bridgeCommand & " native-command --project " & quoted form of projectID & " --profile codex-" & levelName & " --reason " & quoted form of why
   my inTerminal(nativeCommand)
  else if actionName is item 3 of actions then
   try
    do shell script bridgeCommand & " open"
   on error
    my inTerminal(bridgeCommand & " start --open")
   end try
  else if actionName is item 4 of actions then
   display dialog (do shell script bridgeCommand & " service-status") buttons {"OK"} default button "OK"
  else if actionName is item 5 of actions then
   display dialog (do shell script bridgeCommand & " stop") buttons {"OK"} default button "OK"
  else if actionName is item 6 of actions then
   my inTerminal(bridgeCommand & " restart --open")
  else if actionName is item 7 of actions then
   set projectFolder to POSIX path of (choose folder with prompt "Зарегистрировать каталог: файлы проекта не изменяются")
   do shell script bridgeCommand & " project-add --project-root " & quoted form of projectFolder
   display dialog "Проект зарегистрирован. Память, задачи и разрешения созданы отдельно." buttons {"OK"}
  else if actionName is item 8 of actions then
   set parentFolder to POSIX path of (choose folder with prompt "Родительский каталог нового проекта")
   set newName to text returned of (display dialog "Имя нового каталога" default answer "Новый проект")
   if newName contains "/" or newName is "" or newName is "." or newName is ".." then error "Выберите простое имя каталога."
   do shell script bridgeCommand & " project-new --project-root " & quoted form of (parentFolder & newName)
   display dialog "Новый проект зарегистрирован." buttons {"OK"}
  else if actionName is item 9 of actions then
   do shell script bridgeCommand & " emergency-stop"
   display dialog "Новые запуски заблокированы, разрешения отозваны. Уже открытый чат продолжает существовать; Bridge не управляет всем процессом Codex." buttons {"OK"}
  else if actionName is item 10 of actions then
   do shell script bridgeCommand & " resume"
   display dialog "Остановка снята. Старые задачи автоматически не повторяются." buttons {"OK"}
  end if
 on error errorText number errorNumber
  if errorNumber is not -128 then display dialog errorText with title "Agent Bridge" buttons {"OK"} default button "OK"
 end try
end run

on inTerminal(commandText)
 tell application "Terminal"
  activate
  do script commandText
 end tell
end inTerminal
