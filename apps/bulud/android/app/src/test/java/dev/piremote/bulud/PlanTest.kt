package dev.piremote.bulud

import dev.piremote.bulud.sync.Action
import dev.piremote.bulud.sync.Direction
import dev.piremote.bulud.sync.Known
import dev.piremote.bulud.sync.Local
import dev.piremote.bulud.sync.Remote
import dev.piremote.bulud.sync.makePlan
import dev.piremote.bulud.sync.toLocalName
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanTest {
    private fun file(id: String, name: String = "$id.txt", parent: String? = null, content: String = "$id-1", size: Long = 5) =
        Remote(id, parent, name, content, size, false)
    private fun folder(id: String, name: String = id, parent: String? = null) = Remote(id, parent, name, id, 0, true)
    private fun here(path: String, size: Long = 5, at: Long = 100) = Local(path, size, at, false)
    private fun dir(path: String) = Local(path, 0, 0, true)
    private fun known(id: String, path: String = "$id.txt", content: String = "$id-1", isHere: Boolean = true) =
        Known(id, path, path.substringAfterLast('/'), content, 5, 100, false, isHere)
    private fun knownDir(id: String, path: String = id) = Known(id, path, path.substringAfterLast('/'), id, 0, 0, true)

    @Test fun nothingToDo() {
        val plan = makePlan(listOf(folder("f"), file("a", parent = "f")), listOf(dir("f"), here("f/a.txt")), listOf(knownDir("f"), known("a", "f/a.txt")))
        assertEquals(emptyList<Action>(), plan)
    }

    @Test fun firstSyncTakesBothSides() {
        val plan = makePlan(listOf(folder("f"), file("a", parent = "f")), listOf(dir("mine"), here("mine/b.txt")), emptyList())
        assertEquals(
            listOf(
                Action.CreateFolderHere(folder("f"), "f"),
                Action.CreateFolderThere("mine"),
                Action.Download(file("a", parent = "f"), "f/a.txt"),
                Action.Upload("mine/b.txt"),
            ),
            plan,
        )
    }

    @Test fun sameNameOnBothSidesIsCompared() {
        val plan = makePlan(listOf(folder("f"), file("a", parent = "f")), listOf(dir("f"), here("f/a.txt")), emptyList())
        assertEquals(listOf(Action.Remember(knownDir("f")), Action.Compare(file("a", parent = "f"), "f/a.txt")), plan)
    }

    @Test fun newVersionsGoTheRightWay() {
        assertEquals(listOf(Action.Download(file("a", content = "a-2"), "a.txt")), makePlan(listOf(file("a", content = "a-2")), listOf(here("a.txt")), listOf(known("a"))))
        assertEquals(listOf(Action.UploadVersion(known("a"), "a.txt")), makePlan(listOf(file("a")), listOf(here("a.txt", at = 200)), listOf(known("a"))))
    }

    @Test fun changedOnBothSidesKeepsBoth() {
        val changed = file("a", content = "a-2")
        assertEquals(listOf(Action.KeepBoth(changed, "a.txt")), makePlan(listOf(changed), listOf(here("a.txt", size = 9)), listOf(known("a"))))
    }

    @Test fun deletedOnTheServer() {
        val plan = makePlan(emptyList(), listOf(dir("f"), dir("f/g"), here("f/g/a.txt")), listOf(knownDir("f"), knownDir("g", "f/g"), known("a", "f/g/a.txt")))
        assertEquals(listOf("f/g/a.txt", "f/g", "f"), plan.map { (it as Action.DeleteHere).path })
    }

    @Test fun deletedOnTheServerButChangedHere() {
        val plan = makePlan(emptyList(), listOf(here("a.txt", at = 200)), listOf(known("a")))
        assertEquals(listOf(Action.Forget(known("a")), Action.Upload("a.txt")), plan)
    }

    @Test fun deletedHereStaysOnTheServer() {
        val plan = makePlan(listOf(file("a")), emptyList(), listOf(known("a")))
        assertEquals(listOf(Action.Remember(known("a", isHere = false))), plan)
        // and does not come back
        assertEquals(emptyList<Action>(), makePlan(listOf(file("a", content = "a-2")), emptyList(), listOf(known("a", isHere = false))))
    }

    @Test fun deletedHereGoesToTheTrashIfAsked() {
        val remotes = listOf(folder("f"), file("a", parent = "f"), file("b"))
        val plan = makePlan(remotes, listOf(here("b.txt")), listOf(knownDir("f"), known("a", "f/a.txt"), known("b")), deletesThere = true)
        assertEquals(listOf(Action.TrashThere(knownDir("f"))), plan)
    }

    @Test fun renamedHere() {
        val plan = makePlan(listOf(file("a")), listOf(here("new.txt")), listOf(known("a")), deletesThere = true)
        assertEquals(listOf(Action.MoveThere(known("a"), "new.txt")), plan)
    }

    @Test fun twoAlikeAreNotTakenForARename() {
        val plan = makePlan(listOf(file("a")), listOf(here("x.txt"), here("y.txt")), listOf(known("a")))
        assertEquals(setOf(Action.Remember(known("a", isHere = false)), Action.Upload("x.txt"), Action.Upload("y.txt")), plan.toSet())
    }

    @Test fun folderRenamedOnTheServer() {
        val remotes = listOf(folder("f", "Neu"), file("a", parent = "f", content = "a-2"))
        val plan = makePlan(remotes, listOf(dir("Old"), here("Old/a.txt"), here("Old/b.txt")), listOf(knownDir("f", "Old"), known("a", "Old/a.txt")))
        assertEquals(
            listOf(Action.MoveHere(knownDir("f", "Old"), "Old", "Neu", "Neu"), Action.Download(remotes[1], "Neu/a.txt"), Action.Upload("Neu/b.txt")),
            plan,
        )
    }

    @Test fun movedToAnotherFolderOnTheServer() {
        val remotes = listOf(folder("f"), file("a", parent = "f"))
        val plan = makePlan(remotes, listOf(dir("f"), here("a.txt")), listOf(knownDir("f"), known("a")))
        assertEquals(listOf(Action.MoveHere(known("a"), "a.txt", "f/a.txt", "a.txt")), plan)
    }

    @Test fun onlyFromTheServer() {
        val plan = makePlan(listOf(file("a"), file("b")), listOf(here("a.txt", at = 200), here("mine.txt")), listOf(known("a")), Direction.FROM_SERVER)
        assertEquals(listOf(Action.Download(file("b"), "b.txt")), plan)
    }

    @Test fun onlyToTheServer() {
        val plan = makePlan(listOf(file("a", content = "a-2"), file("b")), listOf(here("a.txt"), here("mine.txt"), here("c.txt")), listOf(known("a"), known("c")), Direction.TO_SERVER)
        assertEquals(listOf(Action.Upload("mine.txt")), plan)
    }

    @Test fun leftOutFolderGoesFromThePhoneOnly() {
        val remotes = listOf(folder("f"), file("a", parent = "f"))
        val plan = makePlan(remotes, listOf(dir("f"), here("f/a.txt")), listOf(knownDir("f"), known("a", "f/a.txt")), deletesThere = true, excludedIds = setOf("f"))
        assertEquals(listOf(Action.DeleteHere(known("a", "f/a.txt"), "f/a.txt"), Action.DeleteHere(knownDir("f"), "f")), plan)
    }

    @Test fun namesThatAPhoneCannotTellApart() {
        val plan = makePlan(listOf(file("1", "A.txt"), file("2", "a.txt"), file("3", "what?.txt"), file("4", "a.txt")), emptyList(), emptyList())
        assertEquals(listOf("A.txt", "a (2).txt", "what_.txt", "a (3).txt"), plan.map { (it as Action.Download).path })
        assertEquals("_.env", toLocalName(".env"))
    }

    @Test fun aDuplicateKeepsItsNameWhenTheFirstOneGoes() {
        val known = Known("2", "a (2).txt", "a.txt", "2-1", 5, 100, false)
        assertTrue(makePlan(listOf(file("2", "a.txt")), listOf(here("a (2).txt")), listOf(known)).isEmpty())
    }
}
